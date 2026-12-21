"""令牌、遮盖与浏览器类别。不记录凭据，也不保存完整请求头。"""
from __future__ import annotations

import hashlib
import secrets


def new_token(nbytes: int = 32) -> str:
    return secrets.token_urlsafe(nbytes)


def new_state() -> str:
    return secrets.token_hex(32)


def token_hash(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def same(a: str | None, b: str | None) -> bool:
    return bool(a) and bool(b) and secrets.compare_digest(a, b)


def mask_email(email: str) -> str:
    local, _, domain = (email or "").partition("@")
    if not domain:
        return "***"
    return (local[:1] or "*") + "***@" + domain


def browser_category(user_agent: str) -> str:
    """只保留浏览器与系统大类，供设备列表展示。"""
    ua = (user_agent or "")[:500]
    if "Edg/" in ua:
        browser = "Edge"
    elif "OPR/" in ua or "Opera" in ua:
        browser = "Opera"
    elif "Firefox/" in ua:
        browser = "Firefox"
    elif "Chrome/" in ua or "CriOS" in ua:
        browser = "Chrome"
    elif "Safari/" in ua:
        browser = "Safari"
    else:
        browser = "其他浏览器"
    if any(x in ua for x in ("iPhone", "iPad", "iPod")):
        system = "iOS"
    elif "Android" in ua:
        system = "Android"
    elif "Windows" in ua:
        system = "Windows"
    elif "Mac OS X" in ua or "Macintosh" in ua:
        system = "macOS"
    elif "Linux" in ua or "X11" in ua:
        system = "Linux"
    else:
        system = "其他系统"
    return f"{browser} · {system}"


def safe_return_to(value: str | None, allowed: set[str]) -> str:
    """只接受本站已登记的路径；其余一律回到本人首页。"""
    if not value or len(value) > 512 or not value.startswith("/") or value.startswith("//"):
        return "/"
    if any(ch in value for ch in ("\\", "\r", "\n", "\t")) or ":" in value.split("/", 2)[1]:
        return "/"
    path = value.split("?", 1)[0].split("#", 1)[0]
    return value if path in allowed else "/"
