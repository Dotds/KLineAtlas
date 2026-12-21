"""响应头、Cookie、日志与配置边界。"""
import hashlib
import logging
import ssl
from urllib.parse import parse_qs, urlsplit

import pytest

from atlas_service.config import Config, ConfigError

import httpx

from .helpers import (UA, Service, begin_flow, csrf_of, free_port, login, select_identity,
                      self_signed_certificate)
from .oidc_stub import create_stub

ALICE = "lin.an@example.test"


def test_security_headers(service, stub):
    client = service.client()
    assert login(client, stub, "alice", invite=service.invite(ALICE)).status_code == 200
    response = client.get("/")
    assert response.headers["cache-control"] == "no-store"
    assert response.headers["x-frame-options"] == "DENY"
    assert response.headers["x-content-type-options"] == "nosniff"
    assert response.headers["referrer-policy"] == "same-origin"
    assert response.headers["cross-origin-resource-policy"] == "same-origin"
    policy = response.headers["content-security-policy"]
    assert "frame-ancestors 'none'" in policy and "connect-src 'self'" in policy
    assert f"form-action 'self' {stub.issuer}" in policy
    assert "cookie" in response.headers["vary"].lower()
    assert response.headers["x-trace-id"]
    assert client.get("/healthz").headers["cache-control"] == "no-store"


def test_cookie_attributes_and_hashed_storage(service, stub):
    token = service.invite(ALICE)
    client = service.client()
    select_identity(client, stub, "alice")
    client.get("/auth/start", params={"invite": token})
    begin = begin_flow(client, token)
    txn = next(c for c in begin.headers.get_list("set-cookie") if c.startswith("atlas_txn="))
    assert "HttpOnly" in txn and "Path=/auth" in txn and "SameSite=lax" in txn
    callback = client.get(begin.headers["location"], follow_redirects=False).headers["location"]
    done = client.get(callback, follow_redirects=False)
    cookies = done.headers.get_list("set-cookie")
    session = next(c for c in cookies if c.startswith("atlas_session="))
    csrf = next(c for c in cookies if c.startswith("atlas_csrf="))
    assert "HttpOnly" in session and "SameSite=lax" in session and "Path=/" in session
    assert "Secure" not in session and "HttpOnly" not in csrf
    assert any(c.startswith("atlas_txn=") and "Max-Age=0" in c for c in cookies)

    raw = client.cookies.get("atlas_session")
    stored = service.scalar("SELECT token_hash FROM atlas.sessions")
    assert raw and stored == hashlib.sha256(raw.encode()).hexdigest() and raw != stored
    body = client.get("/api/v1/me").text
    assert raw not in body and csrf_of(client) not in body


def test_https_origin_uses_secure_host_prefixed_cookies(database, stub):
    port = free_port()
    service = Service(app_url=database["app_url"], owner_url=database["owner_url"],
                      site_id=database["site_id"], stub=stub, port=port, origin=f"https://localhost:{port}")
    try:
        assert service.config.session_cookie == "__Host-atlas_session"
        assert service.config.csrf_cookie == "__Host-atlas_csrf"
        begin = service.client().post("/auth/begin", data={}, follow_redirects=False)
        assert begin.status_code == 303
        cookie = begin.headers["set-cookie"]
        assert cookie.startswith("__Secure-atlas_txn=") and "Secure" in cookie and "HttpOnly" in cookie
        assert begin.headers["strict-transport-security"] == "max-age=31536000"
    finally:
        service.stop()


def test_join_page_masks_the_invited_address(service, stub):
    page = service.client().get("/auth/start", params={"invite": service.invite(ALICE)})
    assert page.status_code == 200
    assert ALICE not in page.text and "l***@example.test" in page.text
    assert page.headers["referrer-policy"] == "same-origin"


def test_logs_exclude_tokens_and_query_strings(service, stub, caplog):
    caplog.set_level(logging.INFO, logger="atlas.service")
    token = service.invite(ALICE)
    client = service.client()
    select_identity(client, stub, "alice")
    client.get("/auth/start", params={"invite": token})
    callback = client.get(begin_flow(client, token).headers["location"],
                          follow_redirects=False).headers["location"]
    code = parse_qs(urlsplit(callback).query)["code"][0]
    client.get(callback)
    text = "\n".join(record.getMessage() for record in caplog.records)
    assert "/auth/callback" in text
    for secret in (token, code, client.cookies.get("atlas_session")):
        assert secret not in text


def test_logs_exclude_session_references(service, stub, caplog):
    caplog.set_level(logging.INFO, logger="atlas.service")
    client = service.client()
    assert login(client, stub, "alice", invite=service.invite(ALICE)).status_code == 200
    other = service.client()
    assert login(other, stub, "alice").status_code == 200
    target = other.get("/api/v1/me").json()["session"]["id"]
    revoked = client.delete(f"/api/v1/me/sessions/{target}", headers={"X-CSRF-Token": csrf_of(client)})
    assert revoked.status_code == 204
    assert client.get("/nope/" + target).status_code == 404
    text = "\n".join(record.getMessage() for record in caplog.records)
    assert "/api/v1/me/sessions/{id}" in text
    for secret in (target, client.cookies.get("atlas_session"), "/nope/"):
        assert secret not in text


def test_identity_provider_outage_does_not_fall_back(database):
    """身份服务不可用时只显示无法确认账户，不回落到访客或旧值。"""
    _, down = create_stub(f"http://127.0.0.1:{free_port()}")
    service = Service(app_url=database["app_url"], owner_url=database["owner_url"],
                      site_id=database["site_id"], stub=down, port=free_port())
    try:
        client = service.client()
        assert client.get("/login").status_code == 200
        response = client.post("/auth/begin", data={}, follow_redirects=False)
        assert response.status_code == 503 and "暂时无法确认账户" in response.text
        assert "atlas_session" not in client.cookies and "atlas_txn" not in client.cookies
        assert client.get("/api/v1/me").status_code == 401
        assert service.scalar("SELECT count(*) FROM atlas.auth_requests") == 0
    finally:
        service.stop()


def test_https_logout_removes_browser_cookies(database, stub, tmp_path):
    key_path, cert_path = self_signed_certificate(tmp_path)
    service = Service(app_url=database["app_url"], owner_url=database["owner_url"],
                      site_id=database["site_id"], stub=stub, port=free_port(), tls=(key_path, cert_path))
    try:
        client = httpx.Client(base_url=service.base_url, verify=ssl.create_default_context(cafile=cert_path), follow_redirects=True, timeout=20,
                              headers={"user-agent": UA, "origin": service.url})
        assert login(client, stub, "alice", invite=service.invite(ALICE)).status_code == 200
        assert client.cookies.get("__Host-atlas_session")
        assert service.scalar("SELECT count(*) FROM atlas.sessions WHERE revoked_at IS NULL") == 1
        done = client.post("/api/v1/logout", json={"scope": "current"},
                            headers={"X-CSRF-Token": client.cookies.get("__Host-atlas_csrf")})
        assert done.status_code == 204
        # httpx 的 Cookie 容器不实现 __Host- 前缀规则，必须核对原始的删除指令。
        deletions = {header.partition("=")[0]: header for header in done.headers.get_list("set-cookie")}
        for name, path in (("__Host-atlas_session", "Path=/"), ("__Host-atlas_csrf", "Path=/"),
                           ("__Host-atlas_lock", "Path=/"), ("__Secure-atlas_invite", "Path=/auth")):
            header = deletions.get(name, "")
            assert "Max-Age=0" in header and "Secure" in header and path in header, (name, header)
            assert client.cookies.get(name) is None, name
        assert service.scalar("SELECT count(*) FROM atlas.sessions WHERE revoked_at IS NULL") == 0
        assert client.get("/api/v1/me").status_code == 401
    finally:
        service.stop()


def test_login_attempts_are_rate_limited(database, stub):
    service = Service(app_url=database["app_url"], owner_url=database["owner_url"],
                      site_id=database["site_id"], stub=stub, port=free_port(), rate=2)
    try:
        client = service.client()
        for _ in range(2):
            assert client.post("/auth/begin", data={}, follow_redirects=False).status_code == 303
        limited = client.post("/auth/begin", data={}, follow_redirects=False)
        assert limited.status_code == 429 and limited.headers["retry-after"] == "60"
    finally:
        service.stop()


def test_begin_requires_same_origin(service, stub):
    response = service.client().post("/auth/begin", data={}, follow_redirects=False,
                                     headers={"origin": "https://evil.example"})
    assert response.status_code == 403


def test_entry_point_disables_the_raw_access_log():
    from atlas_service.runtime import configure_logging

    access = logging.getLogger("uvicorn.access")
    access.disabled = False
    service = logging.getLogger("atlas.service")
    service.handlers.clear()
    configure_logging()
    assert access.disabled is True and service.handlers and service.level == logging.INFO


def test_config_boundaries():
    env = {
        "ATLAS_DATABASE_URL": "postgresql://atlas_app@127.0.0.1:5432/atlas",
        "ATLAS_ORIGIN": "http://localhost:8080",
        "ATLAS_SITE_SLUG": "home",
        "ATLAS_OIDC_ISSUER": "https://issuer.example",
        "ATLAS_OIDC_CLIENT_ID": "client",
    }
    config = Config.from_env(env)
    assert not config.secure_cookies and config.session_cookie == "atlas_session"
    assert config.session_idle_seconds == 1800 and config.session_max_seconds == 43200
    secure = Config.from_env({**env, "ATLAS_ORIGIN": "https://atlas.example"})
    assert secure.secure_cookies and secure.redirect_uri == "https://atlas.example/auth/callback"
    for override in ({"ATLAS_ORIGIN": "http://atlas.example"},
                     {"ATLAS_OIDC_ISSUER": "http://issuer.example"},
                     {"ATLAS_SESSION_IDLE_SECONDS": "8000"},
                     {"ATLAS_SESSION_IDLE_SECONDS": "abc"},
                     {"ATLAS_DATABASE_URL": ""}):
        with pytest.raises(ConfigError):
            Config.from_env({**env, **override})
