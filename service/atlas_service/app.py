"""账户版服务入口。个人版静态站不使用本模块。"""
from __future__ import annotations

import functools
import logging
import re
import secrets
import time
import uuid
from collections import defaultdict, deque
from contextlib import asynccontextmanager
from dataclasses import dataclass
from datetime import datetime
from pathlib import Path
from urllib.parse import quote, urlsplit

from starlette.applications import Starlette
from starlette.datastructures import MutableHeaders
from starlette.requests import Request
from starlette.responses import HTMLResponse, JSONResponse, RedirectResponse, Response
from starlette.routing import Route

from . import management, pages
from . import market as market_routes
from . import private, watch, sources, research, alerts, privacy, live
from .config import Config
from .db import create_pool, set_context, transaction
from .oidc import OidcAdapter, OidcError, OidcUnavailable
from .security import browser_category, mask_email, new_state, new_token, safe_return_to, same, token_hash
from .web import api_error, csrf_ok, trace_of as _trace

log = logging.getLogger("atlas.service")
STATIC = Path(__file__).with_name("static")
ALLOWED_RETURN_PATHS = {"/desk","/", "/sessions", "/login"}
CSP = ("default-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'; "
       "style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'")
def content_security_policy(issuer_origin: str) -> str:
    """表单提交后会跳转到身份提供方，form-action 需要放行该来源。"""
    return CSP.replace("form-action 'self'", f"form-action 'self' {issuer_origin}", 1)


UUID_SEGMENT = re.compile(r"[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}")
SAFE_SEGMENT = re.compile(r"[A-Za-z0-9._~{}-]{1,32}")


def log_path(scope, status: int) -> str:
    """日志只记路由形状：会话编号等标识脱敏，未命中的路径不记原文。"""
    if status == 404:
        return "404"
    path = UUID_SEGMENT.sub("{id}", scope.get("path", ""))
    return "/".join(part if part == "" or SAFE_SEGMENT.fullmatch(part) else "?" for part in path.split("/"))


OUTCOMES = {
    "invite_expired": ("邀请已过期，请重新申请。", 410),
    "invite_consumed": ("该邀请已被使用。", 409),
    "invite_revoked": ("该邀请已失效，请重新申请。", 410),
    "invite_invalid": ("该邀请无效。", 404),
    "invite_identity_mismatch": ("当前身份与受邀地址不符，请使用受邀邮箱对应的账号登录。", 403),
    "no_membership": ("当前账号尚未开通本站。", 403),
    "membership_suspended": ("该账号已暂停使用。", 403),
    "identity_unverified": ("身份提供方尚未确认邮箱。", 403),
}
FAILURES = {
    "unauthenticated": "尚未登录。",
    "session_expired": "会话已到时限，请重新登录。",
    "session_locked": "会话已锁定，请重新确认身份。",
    "membership_inactive": "账号已暂停使用。",
    "logged_out": "已退出。",
}


@dataclass(frozen=True)
class Principal:
    session_id: str
    membership_id: str
    site_id: str
    user_id: str
    role: str
    authz_version: int
    csrf_token: str
    browser: str
    last_active_at: datetime
    step_up_fresh: bool
    display_name: str
    email: str


class AuthFailure(Exception):
    def __init__(self, code: str):
        super().__init__(code)
        self.code = code


class RateLimiter:
    """登录入口的简单限流，按来源地址计数。"""

    def __init__(self, limit: int, window: float = 60.0):
        self.limit, self.window = limit, window
        self._hits: dict[str, deque] = defaultdict(deque)

    def allow(self, key: str) -> bool:
        now = time.monotonic()
        hits = self._hits[key]
        while hits and hits[0] <= now - self.window:
            hits.popleft()
        if len(hits) >= self.limit:
            return False
        hits.append(now)
        if len(self._hits) > 4096:
            for stale in [k for k, v in self._hits.items() if not v or v[-1] <= now - self.window]:
                self._hits.pop(stale, None)
        return True


class Guard:
    """统一安全响应头、追踪号与不含私人内容的访问日志。"""

    def __init__(self, app, csp: str = CSP, secure: bool = False):
        self.app, self.csp, self.secure = app, csp, secure

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            return await self.app(scope, receive, send)
        trace = uuid.uuid4().hex
        scope.setdefault("state", {})["trace_id"] = trace
        started, status = time.monotonic(), 0

        async def send_wrapper(message):
            nonlocal status
            if message["type"] == "http.response.start":
                status = message["status"]
                headers = MutableHeaders(scope=message)
                headers.setdefault("Cache-Control", "no-store")
                headers.setdefault("X-Content-Type-Options", "nosniff")
                headers.setdefault("X-Frame-Options", "DENY")
                # no-referrer 会让浏览器在提交表单时把 Origin 发成 null，同源校验会误拒。
                headers.setdefault("Referrer-Policy", "same-origin")
                headers.setdefault("Cross-Origin-Resource-Policy", "same-origin")
                headers.setdefault("Content-Security-Policy", self.csp)
                headers.setdefault("X-Trace-Id", trace)
                if self.secure:
                    headers.setdefault("Strict-Transport-Security", "max-age=31536000")
                headers.add_vary_header("Cookie")
            await send(message)

        try:
            await self.app(scope, receive, send_wrapper)
        except Exception:
            log.exception("trace=%s unhandled", trace)
            if not status:
                body = {"code": "internal", "message": "服务暂时不可用", "trace_id": trace}
                await JSONResponse(body, status_code=500)(scope, receive, send_wrapper)
        finally:
            # 只记录方法与路由形状，不记录查询串、请求体或会话引用。
            log.info("trace=%s %s %s -> %s %.1fms", trace, scope["method"], log_path(scope, status),
                     status, (time.monotonic() - started) * 1000)


def _iso(value: datetime | None) -> str | None:
    return value.isoformat() if value else None


def html_error(request: Request, status: int, message: str) -> HTMLResponse:
    return HTMLResponse(pages.error_page(request.app.state.site["name"], message), status_code=status)


async def authenticate(conn, request: Request, honor_lock: bool = True) -> Principal:
    """先用令牌摘要找到会话，再切到本人上下文读取成员与身份。"""
    app = request.app
    config: Config = app.state.config
    token = request.cookies.get(config.session_cookie)
    if not token:
        raise AuthFailure("unauthenticated")
    digest = token_hash(token)
    await set_context(conn, session_token_hash=digest)
    cur = await conn.execute(
        "SELECT id, site_id, user_id, membership_id, csrf_token, browser, last_active_at,"
        " (expires_at <= clock_timestamp()) AS expired,"
        " (last_active_at <= clock_timestamp() - make_interval(secs => %(idle)s)) AS idle,"
        " (last_auth_at > now() - make_interval(secs => %(step_up)s)) AS step_up_fresh"
        " FROM atlas.sessions WHERE token_hash = %(digest)s AND revoked_at IS NULL",
        {"idle": config.session_idle_seconds, "step_up": config.step_up_seconds, "digest": digest})
    row = await cur.fetchone()
    if not row or str(row["site_id"]) != str(app.state.site["site_id"]):
        raise AuthFailure("unauthenticated")
    await set_context(conn, site_id=row["site_id"], user_id=row["user_id"])
    if row["expired"]:
        raise AuthFailure("session_expired")
    if row["idle"]:
        await conn.execute("UPDATE atlas.sessions SET revoked_at = now() WHERE id = %s AND revoked_at IS NULL",
                           (row["id"],))
        raise AuthFailure("session_locked")
    cur = await conn.execute(
        "SELECT m.role, m.status, m.authz_version, u.display_name, u.email"
        " FROM atlas.memberships m JOIN atlas.users u ON u.id = m.user_id"
        " WHERE m.site_id = %s AND m.user_id = %s", (row["site_id"], row["user_id"]))
    member = await cur.fetchone()
    if not member or member["status"] != "active":
        raise AuthFailure("membership_inactive")
    await set_context(conn, site_id=row["site_id"], user_id=row["user_id"],
                       member_id=row["membership_id"], role=member["role"])
    if honor_lock and request.cookies.get(config.lock_cookie):
        # 成员已请求退出但没有完成（离线或被拒）：下次能连上服务器时直接撤销会话，
        # 不再展示任何内容。标记本身不携带权限，被伪造的后果只是会话结束。
        await conn.execute("UPDATE atlas.sessions SET revoked_at = now() WHERE id = %s AND revoked_at IS NULL",
                           (row["id"],))
        raise AuthFailure("logged_out")
    return Principal(
        session_id=str(row["id"]), membership_id=str(row["membership_id"]),
        site_id=str(row["site_id"]), user_id=str(row["user_id"]),
        role=member["role"], authz_version=member["authz_version"], csrf_token=row["csrf_token"],
        browser=row["browser"], last_active_at=row["last_active_at"], step_up_fresh=row["step_up_fresh"],
        display_name=member["display_name"], email=member["email"])


def requires_session(page: bool = False):
    """会话校验包装器。校验失败时事务仍提交，以便写入锁定或撤销。"""
    def decorate(handler):
        @functools.wraps(handler)
        async def wrapper(request: Request):
            async with transaction(request.app.state.pool) as conn:
                try:
                    principal = await authenticate(conn, request)
                except AuthFailure as failure:
                    if not page:
                        response = api_error(request, 401, failure.code, FAILURES[failure.code])
                    else:
                        response = RedirectResponse(
                            "/login?reason=" + failure.code + "&return_to=" + quote(request.url.path, safe="/"),
                            status_code=303)
                    return clear_lock_cookie(response, request.app.state.config)
                binding=request.headers.get("X-CSRF-Token")
                if request.method=="GET" and binding is not None and not same(binding,principal.csrf_token):
                    return api_error(request,401,"session_changed","此标签页的身份已变更")
                if request.method in ("POST","PUT","PATCH","DELETE") and request.url.path.startswith("/api/v1/admin/"):
                    actor=await (await conn.execute("SELECT atlas.check_member_version(%s) AS ok",(principal.authz_version,))).fetchone()
                    if not actor["ok"]:return api_error(request,403,"changed","操作人权限已变化")
                pending=await (await conn.execute("SELECT 1 FROM atlas.private_objects WHERE kind='erase'")).fetchone()
                if pending and request.url.path!="/api/v1/me/withdraw":
                    if page:
                        return HTMLResponse(pages._layout("注销等待期",
                            '<h1>账户已冻结</h1><p>提交注销后 7 天内可撤回。</p><button id="withdraw">撤回并重新登录</button>',principal.csrf_token))
                    return api_error(request,403,"closing","账户已冻结")
                return await handler(request, principal, conn)
        return wrapper
    return decorate


def optional_session(handler):
    """允许失效会话通过的包装器，用于重复退出这类没有副作用的请求。"""
    @functools.wraps(handler)
    async def wrapper(request: Request):
        async with transaction(request.app.state.pool) as conn:
            try:
                # 退出接口本身就是完成退出，不受退出标记影响。
                principal = await authenticate(conn, request, honor_lock=False)
            except AuthFailure:
                principal = None
            return await handler(request, principal, conn)
    return wrapper


async def touch(conn, principal: Principal) -> None:
    await conn.execute(
        "UPDATE atlas.sessions SET last_active_at = now()"
        " WHERE id = %s AND last_active_at < now() - interval '15 seconds'", (principal.session_id,))


async def json_body(request: Request) -> dict:
    if "application/json" not in request.headers.get("content-type", ""):
        raise ValueError("content_type")
    body = await request.json()
    if not isinstance(body, dict):
        raise ValueError("shape")
    return body


def clear_session_cookies(response: Response, config: Config) -> Response:
    # 带前缀的 Cookie 必须带 Secure 才会被浏览器接受删除。
    response.delete_cookie(config.session_cookie, path="/", secure=config.secure_cookies,
                           httponly=True, samesite="lax")
    response.delete_cookie(config.csrf_cookie, path="/", secure=config.secure_cookies, samesite="lax")
    clear_lock_cookie(response, config)
    clear_invite_cookie(response, config)
    return response


def clear_lock_cookie(response: Response, config: Config) -> Response:
    response.delete_cookie(config.lock_cookie, path="/", secure=config.secure_cookies, samesite="lax")
    return response


def clear_invite_cookie(response: Response, config: Config) -> Response:
    response.delete_cookie(config.invite_cookie, path="/auth", secure=config.secure_cookies,
                           httponly=True, samesite="lax")
    return response


# ---------- 页面 ----------

async def home(request: Request, principal: Principal, conn) -> Response:
    cur = await conn.execute(
        "SELECT revision, reverse_colors FROM atlas.preferences"
        " WHERE site_id = %s AND owner_id = %s AND id = 'main'", (principal.site_id, principal.user_id))
    row = await cur.fetchone()
    html = pages.home_page(
        request.app.state.site["name"], display_name=principal.display_name,
        masked_email=mask_email(principal.email), role=principal.role,
        reverse_colors=bool(row and row["reverse_colors"]), revision=row["revision"] if row else 0,
        csrf=principal.csrf_token)
    return HTMLResponse(html)


async def sessions_page(request: Request, principal: Principal, conn) -> Response:
    rows = await list_sessions(conn, principal, request.app.state.config)
    html = pages.sessions_page(request.app.state.site["name"], csrf=principal.csrf_token,
                               rows=rows, step_up_fresh=principal.step_up_fresh)
    return HTMLResponse(html)


async def login_page(request: Request) -> Response:
    config: Config = request.app.state.config
    return_to = safe_return_to(request.query_params.get("return_to"), ALLOWED_RETURN_PATHS)
    logged_out = (request.query_params.get("logged_out") == "1"
                  or request.query_params.get("reason") == "logged_out")
    async with transaction(request.app.state.pool) as conn:
        try:
            await authenticate(conn, request)
        except AuthFailure as failure:
            if failure.code == "logged_out":
                logged_out = True
        else:
            return clear_invite_cookie(RedirectResponse(return_to, status_code=303), config)
    reason = request.query_params.get("reason", "")
    message = {"session_locked": "会话已锁定，请重新确认身份。",
               "session_expired": "会话已到时限，请重新登录。",
               "membership_inactive": "账号已暂停使用。"}.get(reason)
    if logged_out:
        message = "已退出。请确认要登录的身份。"
        if request.query_params.get("all") == "1":
            message = "已退出本设备。退出全部设备需要登录后再次确认身份。"
    response = HTMLResponse(pages.login_page(request.app.state.site["name"], message, return_to))
    clear_invite_cookie(response, config)
    if logged_out:
        clear_lock_cookie(response, config)
    return response


def _invite_error(request: Request, state: str) -> HTMLResponse:
    message = {"expired": "邀请已过期，请重新申请。", "consumed": "该邀请已被使用。",
               "revoked": "该邀请已失效，请重新申请。"}.get(state, "邀请链接无效。")
    return html_error(request, {"expired": 410, "consumed": 409, "revoked": 410}.get(state, 404), message)


async def join_page(request: Request) -> Response:
    """令牌只在第一次请求的地址里出现，之后改用短时 Cookie，页面与后续请求不再携带令牌。"""
    config: Config = request.app.state.config
    return_to = safe_return_to(request.query_params.get("return_to"), ALLOWED_RETURN_PATHS)
    token = request.query_params.get("invite", "")
    if token:
        async with transaction(request.app.state.pool) as conn:
            cur = await conn.execute("SELECT site_id, state FROM atlas.auth_invite_lookup(%s)",
                                     (token_hash(token),))
            row = await cur.fetchone()
        if not row or row["state"] != "ok" or str(row["site_id"]) != str(request.app.state.site["site_id"]):
            return _invite_error(request, row["state"] if row else "unknown")
        target = "/auth/start" + (f"?return_to={quote(return_to, safe='/')}" if return_to != "/" else "")
        response = RedirectResponse(target, status_code=303)
        response.set_cookie(config.invite_cookie, token, max_age=600, httponly=True,
                            secure=config.secure_cookies, samesite="lax", path="/auth")
        return response
    token = request.cookies.get(config.invite_cookie, "")
    async with transaction(request.app.state.pool) as conn:
        cur = await conn.execute(
            "SELECT site_name, site_id, invited_email, state FROM atlas.auth_invite_lookup(%s)",
            (token_hash(token),))
        row = await cur.fetchone()
    if not row or row["state"] != "ok" or str(row["site_id"]) != str(request.app.state.site["site_id"]):
        return _invite_error(request, row["state"] if row else "unknown")
    return HTMLResponse(pages.join_page(row["site_name"], mask_email(row["invited_email"]), return_to))


async def step_up_page(request: Request) -> Response:
    return_to = safe_return_to(request.query_params.get("return_to"), ALLOWED_RETURN_PATHS)
    async with transaction(request.app.state.pool) as conn:
        try:
            await authenticate(conn, request)
        except AuthFailure as failure:
            return RedirectResponse("/login?reason=" + failure.code, status_code=303)
    return HTMLResponse(pages.step_up_page(request.app.state.site["name"], return_to))


# ---------- 登录流程 ----------

async def begin(request: Request) -> Response:
    """发起授权请求。无论成功与否都清除邀请 Cookie，避免它影响下一个人的登录。"""
    return clear_invite_cookie(await _begin(request), request.app.state.config)


async def _begin(request: Request) -> Response:
    app = request.app
    config: Config = app.state.config
    if not csrf_ok(request):
        return html_error(request, 403, "请求来源无效，请重新开始。")
    if not app.state.limiter.allow(request.client.host if request.client else "unknown"):
        return HTMLResponse(pages.error_page(app.state.site["name"], "登录尝试过于频繁，请稍后再试。"),
                            status_code=429, headers={"Retry-After": "60"})
    form = await request.form()
    # 只有确认页的表单（from_join）或显式传入的令牌才按加入流程处理；
    # 普通登录不消费遗留的邀请 Cookie。
    explicit = form.get("from_join") == "1" or bool((form.get("invite") or "").strip())
    invite_token = ((form.get("invite") or "").strip() or request.cookies.get(config.invite_cookie, "")) if explicit else ""
    return_to = safe_return_to(form.get("return_to"), ALLOWED_RETURN_PATHS)
    purpose = "join" if invite_token else "login"
    if form.get("step_up") == "1":
        purpose = "step_up"
        async with transaction(app.state.pool) as conn:
            try:
                await authenticate(conn, request)
            except AuthFailure as failure:
                return RedirectResponse("/login?reason=" + failure.code, status_code=303)
    state, nonce, verifier = new_state(), secrets.token_urlsafe(24), secrets.token_urlsafe(48)
    try:
        url = await app.state.oidc.authorization_url(state=state, nonce=nonce, code_verifier=verifier)
    except OidcUnavailable:
        return html_error(request, 503, "暂时无法确认账户。")
    except OidcError:
        return html_error(request, 503, "暂时无法确认账户。")
    invite_id = None
    async with transaction(app.state.pool, site_id=app.state.site["site_id"]) as conn:
        if purpose == "join":
            cur = await conn.execute("SELECT invite_id, site_id, state FROM atlas.auth_invite_lookup(%s)",
                                     (token_hash(invite_token),))
            row = await cur.fetchone()
            if not row or row["state"] != "ok" or str(row["site_id"]) != str(app.state.site["site_id"]):
                return html_error(request, 410, "邀请已失效，请重新申请。")
            invite_id = row["invite_id"]
        await conn.execute(
            "INSERT INTO atlas.auth_requests (id, site_id, invite_id, purpose, nonce, code_verifier, return_to, browser, expires_at)"
            " VALUES (%s, %s, %s, %s, %s, %s, %s, %s, now() + make_interval(secs => %s))",
            (state, app.state.site["site_id"], invite_id, purpose, nonce, verifier, return_to,
             browser_category(request.headers.get("user-agent", "")), config.auth_request_seconds))
    response = RedirectResponse(url, status_code=303)
    response.set_cookie(config.txn_cookie, state, max_age=config.auth_request_seconds, httponly=True,
                        secure=config.secure_cookies, samesite="lax", path="/auth")
    return response


async def callback(request: Request) -> Response:
    app = request.app
    config: Config = app.state.config

    def finish(response: Response) -> Response:
        response.delete_cookie(config.txn_cookie, path="/auth", secure=config.secure_cookies,
                               httponly=True, samesite="lax")
        return response

    if request.query_params.get("error"):
        return finish(html_error(request, 400, "登录已取消。"))
    state = request.query_params.get("state", "")
    code = request.query_params.get("code", "")
    if not (state and code and same(state, request.cookies.get(config.txn_cookie))):
        return finish(html_error(request, 400, "登录请求无效或已过期，请重新开始。"))
    # state 只能消费一次，先落库再向身份提供方换取令牌。
    async with transaction(app.state.pool, auth_state=state) as conn:
        cur = await conn.execute(
            "UPDATE atlas.auth_requests SET consumed_at = now()"
            " WHERE id = %s AND consumed_at IS NULL AND expires_at > now()"
            " RETURNING invite_id, purpose, nonce, code_verifier, return_to, created_at", (state,))
        auth = await cur.fetchone()
    if not auth:
        return finish(html_error(request, 400, "登录请求无效或已过期，请重新开始。"))
    try:
        identity = await app.state.oidc.exchange(code=code, code_verifier=auth["code_verifier"], nonce=auth["nonce"])
    except OidcUnavailable:
        return finish(html_error(request, 503, "暂时无法确认账户。"))
    except OidcError:
        return finish(html_error(request, 401, "身份确认失败，请重新登录。"))

    stamp=identity.get("auth_time")
    if type(stamp) is not int or not int(auth["created_at"].timestamp())-3 <= stamp <= time.time()+30 or time.time()-stamp > config.step_up_seconds:
        return finish(html_error(request,401,"需要身份提供方确认本次登录时间。"))
    if auth["purpose"] == "step_up":
        token, csrf = new_token(), new_token()
        async with transaction(app.state.pool) as conn:
            try:
                principal = await authenticate(conn, request)
            except AuthFailure as failure:
                if failure.code == "logged_out":
                    return finish(RedirectResponse("/login?logged_out=1", status_code=303))
                return finish(html_error(request, 401, "会话已失效，请重新登录。"))
            # 再次认证必须是当前会话本人的同一身份。
            cur = await conn.execute(
                "SELECT 1 FROM atlas.identities WHERE user_id = %s AND issuer = %s AND subject = %s",
                (principal.user_id, identity["issuer"], identity["subject"]))
            if not await cur.fetchone():
                return finish(html_error(request, 403, "再次确认的身份与当前会话不符。"))
            if principal.role in ("owner","admin","auditor") and not identity.get("mfa"):
                return finish(html_error(request,403,"管理身份须完成多因素验证。"))
            # 通过后轮换会话令牌与防跨站请求令牌。
            await conn.execute(
                "UPDATE atlas.sessions SET token_hash = %s, csrf_token = %s, last_auth_at = now(), last_active_at = now()"
                " WHERE id = %s AND revoked_at IS NULL", (token_hash(token), csrf, principal.session_id))
        response = RedirectResponse(auth["return_to"], status_code=303)
        response.set_cookie(config.session_cookie, token, max_age=config.session_max_seconds, httponly=True,
                            secure=config.secure_cookies, samesite="lax", path="/")
        response.set_cookie(config.csrf_cookie, csrf, max_age=config.session_max_seconds, httponly=False,
                            secure=config.secure_cookies, samesite="lax", path="/")
        return finish(response)

    token, csrf = new_token(), new_token()
    class MissingMFA(Exception):
        pass
    try:
        async with transaction(app.state.pool) as conn:
            cur = await conn.execute(
                "SELECT outcome,role FROM atlas.auth_complete_login(%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)",
                (app.state.site["site_id"], auth["invite_id"], identity["issuer"], identity["subject"],
                 identity["email"], identity["email_verified"], identity["display_name"],
                 browser_category(request.headers.get("user-agent", "")), token_hash(token), csrf,
                 config.session_max_seconds))
            result = await cur.fetchone()
            if result and result["outcome"]=="ok" and result["role"] in ("owner","admin","auditor") and not identity.get("mfa"):
                raise MissingMFA
    except MissingMFA:
        return finish(html_error(request,403,"管理身份须完成多因素验证。"))
    outcome = result["outcome"] if result else "invalid"
    if outcome != "ok":
        message, status = OUTCOMES.get(outcome, ("无法完成登录，请重新开始。", 400))
        return finish(html_error(request, status, message))
    response = RedirectResponse(auth["return_to"], status_code=303)
    response.set_cookie(config.session_cookie, token, max_age=config.session_max_seconds, httponly=True,
                        secure=config.secure_cookies, samesite="lax", path="/")
    response.set_cookie(config.csrf_cookie, csrf, max_age=config.session_max_seconds, httponly=False,
                        secure=config.secure_cookies, samesite="lax", path="/")
    return finish(response)


# ---------- 本人接口 ----------

async def me(request: Request, principal: Principal, conn) -> Response:
    site = request.app.state.site
    return JSONResponse({
        "site": {"slug": site["slug"], "name": site["name"]},
        "user": {"display_name": principal.display_name, "email_masked": mask_email(principal.email)},
        "role": principal.role,
        "authz_version": principal.authz_version,
        "session": {"id": principal.session_id, "browser": principal.browser,
                    "last_active_at": _iso(principal.last_active_at), "current": True},
    })


async def list_sessions(conn, principal: Principal, config: Config) -> list[dict]:
    cur = await conn.execute(
        "SELECT id, browser, created_at, last_active_at, (id = %(current)s) AS current,"
        " (last_active_at <= clock_timestamp() - make_interval(secs => %(idle)s)) AS locked"
        " FROM atlas.sessions"
        " WHERE site_id = %(site)s AND user_id = %(user)s AND revoked_at IS NULL AND expires_at > now()"
        " ORDER BY (id = %(current)s) DESC, last_active_at DESC",
        {"current": principal.session_id, "idle": config.session_idle_seconds,
         "site": principal.site_id, "user": principal.user_id})
    return [{"id": str(r["id"]), "browser": r["browser"], "created_at": _iso(r["created_at"]),
             "last_active_at": _iso(r["last_active_at"]), "last_active": _iso(r["last_active_at"]),
             "current": r["current"], "locked": r["locked"]} for r in await cur.fetchall()]


async def my_sessions(request: Request, principal: Principal, conn) -> Response:
    rows = await list_sessions(conn, principal, request.app.state.config)
    return JSONResponse({"sessions": [{k: v for k, v in row.items() if k != "last_active"} for row in rows]})


async def touch_session(request: Request, principal: Principal, conn) -> Response:
    if not csrf_ok(request, principal):
        return api_error(request, 403, "csrf_failed", "请求来源或令牌无效。")
    await touch(conn, principal)
    return Response(status_code=204)


async def logout(request: Request, principal: Principal | None, conn) -> Response:
    """退出当前或全部本人会话。重复退出没有副作用。"""
    config: Config = request.app.state.config
    form = "application/x-www-form-urlencoded" in request.headers.get("content-type", "")
    fields = await request.form() if form else {}
    if form:
        scope = fields.get("scope", "current")
    else:
        try:
            body = await json_body(request)
        except ValueError:
            return api_error(request, 400, "invalid_body", "请求体需为 JSON 对象。")
        unknown = sorted(set(body) - {"scope"})
        if unknown:
            return api_error(request, 422, "invalid_field", "只接受 scope 字段。", {"fields": unknown})
        scope = body.get("scope", "current")
    if scope not in ("current", "all"):
        return api_error(request, 422, "invalid_field", "scope 只能是 current 或 all。", {"fields": ["scope"]})
    if principal is None:
        response = RedirectResponse("/login?logged_out=1", status_code=303) if form else Response(status_code=204)
        return clear_session_cookies(response, config)
    if form:
        if not same(fields.get("csrf_token"), principal.csrf_token) or request.headers.get("origin") != config.origin:
            return api_error(request, 403, "csrf_failed", "请求来源或令牌无效。")
    elif not csrf_ok(request, principal):
        return api_error(request, 403, "csrf_failed", "请求来源或令牌无效。")
    if scope == "all":
        if not principal.step_up_fresh:
            if form:
                return RedirectResponse("/auth/step-up?return_to=/", status_code=303)
            return api_error(request, 401, "step_up_required", "请再次确认身份后再退出全部设备。",
                             {"reauth_url": "/auth/step-up?return_to=/sessions"})
        await conn.execute(
            "UPDATE atlas.sessions SET revoked_at = now()"
            " WHERE site_id = %s AND user_id = %s AND revoked_at IS NULL",
            (principal.site_id, principal.user_id))
    else:
        await conn.execute("UPDATE atlas.sessions SET revoked_at = now() WHERE id = %s AND revoked_at IS NULL",
                           (principal.session_id,))
    response = RedirectResponse("/login?logged_out=1", status_code=303) if form else Response(status_code=204)
    return clear_session_cookies(response, config)


async def revoke_session(request: Request, principal: Principal, conn) -> Response:
    """撤销本人某一台设备。他人的编号与不存在的编号返回相同的 404。"""
    config: Config = request.app.state.config
    form = "application/x-www-form-urlencoded" in request.headers.get("content-type", "")
    fields = await request.form() if form else {}
    if form:
        if not same(fields.get("csrf_token"), principal.csrf_token) or request.headers.get("origin") != config.origin:
            return api_error(request, 403, "csrf_failed", "请求来源或令牌无效。")
    elif not csrf_ok(request, principal):
        return api_error(request, 403, "csrf_failed", "请求来源或令牌无效。")
    try:
        target = str(uuid.UUID(request.path_params["session_id"]))
    except ValueError:
        return _revoke_missing(request, form)
    if target == principal.session_id:
        await conn.execute("UPDATE atlas.sessions SET revoked_at = now() WHERE id = %s AND revoked_at IS NULL",
                           (principal.session_id,))
        response = RedirectResponse("/login?logged_out=1", status_code=303) if form else Response(status_code=204)
        return clear_session_cookies(response, config)
    if not principal.step_up_fresh:
        if form:
            return RedirectResponse("/auth/step-up?return_to=/sessions", status_code=303)
        return api_error(request, 401, "step_up_required", "请再次确认身份后再撤销其他设备。",
                         {"reauth_url": "/auth/step-up?return_to=/sessions"})
    cur = await conn.execute(
        "UPDATE atlas.sessions SET revoked_at = now()"
        " WHERE id = %s AND site_id = %s AND user_id = %s AND revoked_at IS NULL RETURNING id",
        (target, principal.site_id, principal.user_id))
    if not await cur.fetchone():
        return _revoke_missing(request, form)
    return RedirectResponse("/sessions", status_code=303) if form else Response(status_code=204)


def _revoke_missing(request: Request, form: bool) -> Response:
    if form:
        return html_error(request, 404, "找不到这台设备。")
    return api_error(request, 404, "not_found", "找不到这台设备。")


async def get_preferences(request: Request, principal: Principal, conn) -> Response:
    cur = await conn.execute(
        "SELECT revision, reverse_colors FROM atlas.preferences"
        " WHERE site_id = %s AND owner_id = %s AND id = 'main'", (principal.site_id, principal.user_id))
    row = await cur.fetchone()
    return JSONResponse({"revision": row["revision"] if row else 0,
                         "reverse_colors": row["reverse_colors"] if row else False})


async def patch_preferences(request: Request, principal: Principal, conn) -> Response:
    """只允许修改涨跌配色，并要求带上当前版本。"""
    if not csrf_ok(request, principal):
        return api_error(request, 403, "csrf_failed", "请求来源或令牌无效。")
    try:
        body = await json_body(request)
    except ValueError:
        return api_error(request, 400, "invalid_body", "请求体需为 JSON 对象。")
    if set(body) != {"reverse_colors"} or not isinstance(body["reverse_colors"], bool):
        return api_error(request, 422, "invalid_field", "只接受 reverse_colors 布尔值。",
                         {"fields": ["reverse_colors"]})
    condition = request.headers.get("if-match", "")
    if not condition:
        return api_error(request, 428, "precondition_required", "请带上 If-Match 版本。")
    if not (condition.startswith('"') and condition.endswith('"') and condition[1:-1].isascii()
            and condition[1:-1].isdigit()):
        return api_error(request, 400, "invalid_precondition", "If-Match 需为带引号的版本号。")
    expected = int(condition[1:-1])
    cur = await conn.execute(
        "SELECT revision FROM atlas.preferences WHERE site_id = %s AND owner_id = %s AND id = 'main'",
        (principal.site_id, principal.user_id))
    row = await cur.fetchone()
    current = row["revision"] if row else 0
    if expected != current:
        return api_error(request, 412, "revision_mismatch", "版本已变化，请重新读取。", {"revision": current})
    if row:
        cur = await conn.execute(
            "UPDATE atlas.preferences SET reverse_colors = %s, revision = revision + 1, updated_at = now()"
            " WHERE site_id = %s AND owner_id = %s AND id = 'main' AND revision = %s RETURNING revision",
            (body["reverse_colors"], principal.site_id, principal.user_id, current))
    else:
        cur = await conn.execute(
            "INSERT INTO atlas.preferences (site_id, owner_id, id, revision, reverse_colors)"
            " VALUES (%s, %s, 'main', 1, %s) ON CONFLICT (site_id, owner_id, id) DO NOTHING RETURNING revision",
            (principal.site_id, principal.user_id, body["reverse_colors"]))
    saved = await cur.fetchone()
    if not saved:
        # 并发首写：另一位请求已先创建，重新读取当前版本。
        cur = await conn.execute(
            "SELECT revision FROM atlas.preferences WHERE site_id = %s AND owner_id = %s AND id = 'main'",
            (principal.site_id, principal.user_id))
        row = await cur.fetchone()
        return api_error(request, 412, "revision_mismatch", "版本已变化，请重新读取。",
                         {"revision": row["revision"] if row else current})
    await touch(conn, principal)
    return JSONResponse({"revision": saved["revision"], "reverse_colors": body["reverse_colors"]})


async def health(request: Request) -> Response:
    return JSONResponse({"status": "ok"})


async def account_js(request: Request) -> Response:
    return Response((STATIC / "account.js").read_bytes(), media_type="text/javascript")


async def desk(request,principal,conn):
    from html import escape
    return HTMLResponse((STATIC / "desk.html").read_text(encoding="utf8").replace("{{csrf}}",escape(principal.csrf_token)))


async def asset(request):
    name=request.path_params["asset"]
    if name in ("chart.js","studies.js","engine.js"):
        path=STATIC.parents[2]/name
    elif name in ("desk.js","desk.css","tools.js","panels.js","plot.js","review.js","review-ui.js","confluence.js","confluence-ui.js","radar.js","radar-ui.js","subscription.js","subscription-ui.js","subscription-review.js"):
        path=STATIC/name
    else:return Response(status_code=404)
    return Response(path.read_bytes(),media_type="text/css" if name.endswith(".css") else "text/javascript")


def create_app(config: Config, *, oidc: OidcAdapter | None = None, market=None) -> Starlette:
    @asynccontextmanager
    async def lifespan(app: Starlette):
        pool = create_pool(config.database_url, max_size=config.pool_max)
        await pool.open()
        try:
            async with pool.connection() as conn:
                cur = await conn.execute("SELECT site_id, slug, name FROM atlas.site_by_slug(%s)",
                                         (config.site_slug,))
                site = await cur.fetchone()
            if not site:
                raise RuntimeError("站点不存在，请先执行 init-site")
            app.state.pool, app.state.site = pool, site
            yield
        finally:
            if isinstance(app.state.market,sources.Sources):await app.state.market.close()
            await pool.close()

    page, api = requires_session(page=True), requires_session()
    app = Starlette(routes=[
        Route("/", page(home)),
        Route("/desk",page(desk)),
        Route("/desk-assets/{asset}",asset),
        Route("/sessions", page(sessions_page)),
        Route("/login", login_page),
        Route("/auth/start", join_page),
        Route("/auth/step-up", step_up_page),
        Route("/auth/begin", begin, methods=["POST"]),
        Route("/auth/callback", callback),
        Route("/api/v1/me/watchlists",api(private.endpoint(watch.watch)),methods=["GET","POST"]),
        Route("/api/v1/me/watchlists/{gid}",api(private.endpoint(watch.watch)),methods=["PATCH"]),
        Route("/api/v1/me/watchlists/{gid}/remove",api(private.endpoint(watch.watch)),methods=["POST"]),
        Route("/api/v1/me/watchlists/batch",api(private.endpoint(watch.watch)),methods=["POST"]),
        Route("/api/v1/me/watchlists/preview",api(private.endpoint(watch.watch)),methods=["POST"]),
        Route("/api/v1/me/changes",api(private.endpoint(watch.changes))),
        Route("/api/v1/me/settings/{kind}",api(private.endpoint(research.settings)),methods=["GET","PUT"]),
        Route("/api/v1/me/journal",api(private.endpoint(research.journal)),methods=["GET","POST","DELETE"]),
        Route("/api/v1/me/events",api(private.endpoint(research.archive)),methods=["GET","POST"]),
        Route("/api/v1/me/replay",api(private.endpoint(research.replay)),methods=["POST"]),
        Route("/api/v1/me/scans",api(private.endpoint(research.candidates)),methods=["POST"]),
        Route("/api/v1/me/scans/evaluate",api(private.endpoint(research.evaluate))),
        Route("/api/v1/me/scans/cancel",api(private.endpoint(research.cancel)),methods=["POST"]),
        Route("/api/v1/me/alerts",api(private.endpoint(alerts.alerts)),methods=["GET","POST","DELETE"]),
        Route("/api/v1/me/inbox",api(private.endpoint(alerts.inbox)),methods=["GET","POST"]),
        Route("/api/v1/me/privacy",api(private.endpoint(privacy.privacy)),methods=["POST"]),
        Route("/api/v1/me/withdraw",api(private.endpoint(privacy.privacy)),methods=["POST"]),
        Route("/api/v1/me/export/{key}",api(private.endpoint(privacy.privacy))),
        Route("/api/v1/me", api(me)),
        Route("/api/v1/me/sessions", api(my_sessions)),
        Route("/api/v1/me/touch", api(touch_session), methods=["POST"]),
        Route("/api/v1/logout", optional_session(logout), methods=["POST"]),
        Route("/api/v1/me/sessions/{session_id}", api(revoke_session), methods=["DELETE"]),
        Route("/sessions/{session_id}/revoke", api(revoke_session), methods=["POST"]),
        Route("/api/v1/me/preferences", api(get_preferences)),
        Route("/api/v1/me/preferences", api(patch_preferences), methods=["PATCH"]),
        Route("/static/account.js", account_js),
        Route("/api/v1/me/capabilities", api(market_routes.capabilities)),
        Route("/api/v1/instruments", api(market_routes.instruments)),
        Route("/api/v1/live",api(live.live)),
        Route("/api/v1/quotes", api(market_routes.market_request)),
        Route("/api/v1/bars", api(market_routes.market_request)),
        Route("/api/v1/depth", api(market_routes.market_request)),
        Route("/api/v1/admin/members", api(management.list_members)),
        Route("/api/v1/admin/members/{member_id}", api(management.set_member_status), methods=["PATCH"]),
        Route("/api/v1/admin/members/{member_id}/grants", api(management.put_grants), methods=["PUT"]),
        Route("/api/v1/admin/members/{member_id}/policy",api(management.policy)),
        Route("/api/v1/admin/members/{member_id}/govern",api(management.govern),methods=["PUT"]),
        Route("/api/v1/admin/invitations", api(management.create_invitation), methods=["POST"]),
        Route("/api/v1/admin/transfers", api(management.create_transfer), methods=["POST"]),
        Route("/api/v1/admin/transfers/{transfer_id}/accept", api(management.accept_transfer), methods=["POST"]),
        Route("/api/v1/admin/transfers/{transfer_id}", api(management.cancel_transfer), methods=["DELETE"]),
        Route("/api/v1/admin/directory",api(management.directory)),
        Route("/api/v1/admin/members/{member_id}/revoke",api(management.revoke_devices),methods=["POST"]),
        Route("/api/v1/admin/status",api(management.status)),
        Route("/api/v1/admin/audit", api(management.list_audit)),
        Route("/healthz", health),
    ], lifespan=lifespan)
    app.state.config = config
    app.state.oidc = oidc or OidcAdapter(
        issuer=config.oidc_issuer, client_id=config.oidc_client_id,
        client_secret=config.oidc_client_secret, scopes=config.oidc_scopes,
        redirect_uri=config.redirect_uri)
    app.state.limiter = RateLimiter(config.auth_rate_per_minute)
    app.state.market = market or sources.Sources()
    issuer = urlsplit(config.oidc_issuer)
    app.add_middleware(Guard, csp=content_security_policy(f"{issuer.scheme}://{issuer.netloc}"),
                       secure=config.secure_cookies)
    return app
