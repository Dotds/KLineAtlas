"""部署配置。只读取环境变量；请求侧不能覆盖任何一项。"""
from __future__ import annotations

import os
from dataclasses import dataclass
from urllib.parse import urlsplit

LOOPBACK = {"127.0.0.1", "localhost", "::1"}


class ConfigError(RuntimeError):
    pass


def _origin(value: str, label: str) -> str:
    parts = urlsplit(value)
    if (parts.scheme not in ("http", "https") or not parts.hostname or parts.path not in ("", "/")
            or parts.query or parts.fragment or parts.username or parts.password):
        raise ConfigError(f"{label} 需为 scheme://host[:port]")
    if parts.scheme == "http" and parts.hostname not in LOOPBACK:
        raise ConfigError(f"{label} 只允许在回环地址使用 http")
    return value.rstrip("/")


def _seconds(env, name: str, default: int, low: int, high: int) -> int:
    raw = env.get(name)
    try:
        value = default if raw in (None, "") else int(raw)
    except ValueError as error:
        raise ConfigError(f"{name} 需为整数") from error
    if not low <= value <= high:
        raise ConfigError(f"{name} 需在 {low} 到 {high} 秒之间")
    return value


def _required(env, name: str) -> str:
    value = env.get(name, "").strip()
    if not value:
        raise ConfigError(f"缺少 {name}")
    return value


@dataclass(frozen=True)
class Config:
    database_url: str
    origin: str
    site_slug: str
    oidc_issuer: str
    oidc_client_id: str
    oidc_client_secret: str | None
    oidc_scopes: str
    session_idle_seconds: int
    session_max_seconds: int
    step_up_seconds: int
    auth_request_seconds: int
    invite_ttl_seconds: int
    auth_rate_per_minute: int
    pool_max: int

    @property
    def secure_cookies(self) -> bool:
        return self.origin.startswith("https://")

    @property
    def session_cookie(self) -> str:
        return "__Host-atlas_session" if self.secure_cookies else "atlas_session"

    @property
    def csrf_cookie(self) -> str:
        return "__Host-atlas_csrf" if self.secure_cookies else "atlas_csrf"

    @property
    def txn_cookie(self) -> str:
        return "__Secure-atlas_txn" if self.secure_cookies else "atlas_txn"

    @property
    def invite_cookie(self) -> str:
        return "__Secure-atlas_invite" if self.secure_cookies else "atlas_invite"

    @property
    def lock_cookie(self) -> str:
        return "__Host-atlas_lock" if self.secure_cookies else "atlas_lock"

    @property
    def redirect_uri(self) -> str:
        return self.origin + "/auth/callback"

    @classmethod
    def from_env(cls, env=None) -> "Config":
        env = os.environ if env is None else env
        idle = _seconds(env, "ATLAS_SESSION_IDLE_SECONDS", 1800, 60, 7200)
        maximum = _seconds(env, "ATLAS_SESSION_MAX_SECONDS", 43200, 300, 86400)
        if idle >= maximum:
            raise ConfigError("空闲锁定时间必须短于会话绝对上限")
        return cls(
            database_url=_required(env, "ATLAS_DATABASE_URL"),
            origin=_origin(_required(env, "ATLAS_ORIGIN"), "ATLAS_ORIGIN"),
            site_slug=_required(env, "ATLAS_SITE_SLUG"),
            oidc_issuer=_origin(_required(env, "ATLAS_OIDC_ISSUER"), "ATLAS_OIDC_ISSUER"),
            oidc_client_id=_required(env, "ATLAS_OIDC_CLIENT_ID"),
            oidc_client_secret=env.get("ATLAS_OIDC_CLIENT_SECRET") or None,
            oidc_scopes=env.get("ATLAS_OIDC_SCOPES") or "openid email profile",
            session_idle_seconds=idle,
            session_max_seconds=maximum,
            step_up_seconds=_seconds(env, "ATLAS_STEP_UP_SECONDS", 300, 30, 3600),
            auth_request_seconds=_seconds(env, "ATLAS_AUTH_REQUEST_SECONDS", 600, 60, 1800),
            invite_ttl_seconds=_seconds(env, "ATLAS_INVITE_TTL_SECONDS", 86400, 60, 172800),
            auth_rate_per_minute=_seconds(env, "ATLAS_AUTH_RATE_PER_MINUTE", 30, 1, 600),
            pool_max=_seconds(env, "ATLAS_POOL_MAX", 8, 1, 32),
        )
