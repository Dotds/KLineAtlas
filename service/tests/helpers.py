"""测试辅助：启动真实 HTTP 服务、签发邀请与完成登录流程。"""
from __future__ import annotations

import socket
import threading
import time
from urllib.parse import urlsplit

import httpx
import psycopg
import uvicorn
from psycopg.rows import dict_row

from atlas_service import admin as admin_ops
from atlas_service.app import create_app
from atlas_service.config import Config

UA = ("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36")


def free_port() -> int:
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


class Server:
    def __init__(self, app, port: int, tls: tuple[str, str] | None = None):
        self.port = port
        self._server = uvicorn.Server(uvicorn.Config(
            app, host="127.0.0.1", port=port, log_level="error", lifespan="on",
            ssl_keyfile=tls[0] if tls else None, ssl_certfile=tls[1] if tls else None))
        self._thread = threading.Thread(target=self._server.run, daemon=True)

    def start(self) -> "Server":
        self._thread.start()
        deadline = time.monotonic() + 20
        while not self._server.started and time.monotonic() < deadline:
            if not self._thread.is_alive():
                raise RuntimeError("服务启动失败")
            time.sleep(0.02)
        if not self._server.started:
            raise RuntimeError("服务启动超时")
        return self

    def stop(self) -> None:
        self._server.should_exit = True
        self._thread.join(timeout=20)


class Service:
    def __init__(self, *, app_url: str, owner_url: str, site_id, stub, port: int,
                 origin: str | None = None, rate: int = 1000, tls: tuple[str, str] | None = None,
                 market=None):
        self.app_url, self.owner_url, self.site_id, self.stub = app_url, owner_url, site_id, stub
        self.base_url = f"{'https' if tls else 'http'}://localhost:{port}"
        self.url = origin or self.base_url
        self.rate = rate
        self.server = Server(create_app(self.config, market=market), port, tls=tls).start()

    @property
    def config(self) -> Config:
        return Config(
            database_url=self.app_url, origin=self.url, site_slug="test-site",
            oidc_issuer=self.stub.issuer, oidc_client_id=self.stub.client_id,
            oidc_client_secret=self.stub.client_secret, oidc_scopes="openid email profile",
            session_idle_seconds=1800, session_max_seconds=43200, step_up_seconds=300,
            auth_request_seconds=600, invite_ttl_seconds=86400, auth_rate_per_minute=self.rate, pool_max=4)

    def client(self, **kwargs) -> httpx.Client:
        headers = {"user-agent": UA, "origin": self.url}
        headers.update(kwargs.pop("headers", {}))
        return httpx.Client(base_url=self.base_url, follow_redirects=True, timeout=20, headers=headers, **kwargs)

    def owner(self):
        return psycopg.connect(self.owner_url, row_factory=dict_row)

    def scalar(self, sql: str, params=()):
        with self.owner() as conn:
            with conn.cursor() as cur:
                cur.execute(sql, params)
                row = cur.fetchone()
        return next(iter(row.values())) if row else None

    def execute(self, sql: str, params=()) -> None:
        with self.owner() as conn:
            with conn.cursor() as cur:
                cur.execute(sql, params)
            conn.commit()

    def invite(self, email: str, role: str = "member", ttl_seconds: int = 86400) -> str:
        with self.owner() as conn:
            token = admin_ops.issue_invite(conn, site_id=self.site_id, email=email,
                                           role=role, ttl_seconds=ttl_seconds)
            conn.commit()
        return token

    def stop(self) -> None:
        self.server.stop()


def select_identity(client: httpx.Client, stub, identity: str) -> None:
    client.cookies.set("stub_identity", identity, domain=urlsplit(stub.issuer).hostname)


def login(client: httpx.Client, stub, identity: str, invite: str | None = None,
          return_to: str | None = None) -> httpx.Response:
    """按真实浏览器流程走完：确认页 → 身份提供方 → 回调 → 首页。"""
    select_identity(client, stub, identity)
    page = client.get("/auth/start", params={"invite": invite}) if invite else client.get("/login")
    assert page.status_code == 200, page.text
    # 邀请令牌在确认页已经换成短时 Cookie；确认页的表单用 from_join 标明这是加入流程。
    data = {"from_join": "1"} if invite else {}
    if return_to:
        data["return_to"] = return_to
    return client.post("/auth/begin", data=data)


def begin_flow(client: httpx.Client, invite: str | None = None, return_to: str | None = None,
               **extra) -> httpx.Response:
    """只发起授权请求，不跟随跳转。"""
    data = {"invite": invite} if invite else {}
    if return_to:
        data["return_to"] = return_to
    data.update(extra)
    return client.post("/auth/begin", data=data, follow_redirects=False)


def complete_flow(client: httpx.Client, begin_response: httpx.Response) -> httpx.Response:
    """从身份提供方的授权地址一路跟随到本站回调与落地页。"""
    return client.get(begin_response.headers["location"])


def csrf_of(client: httpx.Client) -> str:
    return client.cookies.get("atlas_csrf")


def self_signed_certificate(directory) -> tuple[str, str]:
    """为 localhost 生成一天有效的自签证书，返回（私钥路径，证书路径）。"""
    import datetime
    from pathlib import Path
    from cryptography import x509
    from cryptography.hazmat.primitives import hashes, serialization
    from cryptography.hazmat.primitives.asymmetric import rsa
    from cryptography.x509.oid import NameOID
    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    name = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, "localhost")])
    now = datetime.datetime.now(datetime.timezone.utc)
    certificate = (x509.CertificateBuilder().subject_name(name).issuer_name(name)
                   .public_key(key.public_key()).serial_number(x509.random_serial_number())
                   .not_valid_before(now - datetime.timedelta(minutes=1))
                   .not_valid_after(now + datetime.timedelta(days=1))
                   .add_extension(x509.SubjectAlternativeName([x509.DNSName("localhost")]), critical=False)
                   .sign(key, hashes.SHA256()))
    cert_path, key_path = Path(directory) / "cert.pem", Path(directory) / "key.pem"
    cert_path.write_bytes(certificate.public_bytes(serialization.Encoding.PEM))
    key_path.write_bytes(key.private_bytes(serialization.Encoding.PEM,
                                                 serialization.PrivateFormat.TraditionalOpenSSL,
                                                 serialization.NoEncryption()))
    return str(key_path), str(cert_path)
