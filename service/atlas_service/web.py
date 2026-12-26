"""请求级小工具：追踪号、错误响应、状态变更校验与前置条件。"""
from __future__ import annotations

from typing import Any

from starlette.requests import Request
from starlette.responses import JSONResponse

from .security import same


def trace_of(request: Request) -> str:
    return request.scope.get("state", {}).get("trace_id", "")


def api_error(request: Request, status: int, code: str, message: str,
               details: dict | None = None) -> JSONResponse:
    body: dict[str, Any] = {"code": code, "message": message, "trace_id": trace_of(request)}
    if details is not None:
        body["details"] = details
    return JSONResponse(body, status_code=status)


def csrf_ok(request: Request, principal=None) -> bool:
    """状态变更要求同源来源，并且请求头里的令牌等于会话里的令牌。"""
    if request.headers.get("origin") != request.app.state.config.origin:
        return False
    if request.headers.get("sec-fetch-site") not in (None, "same-origin", "none"):
        return False
    if principal is None:
        return True
    sent = request.headers.get("x-csrf-token")
    return bool(sent) and same(sent, principal.csrf_token)


async def json_object(request: Request) -> dict | None:
    """解析 JSON 对象；类型不符时返回 None。"""
    if "application/json" not in request.headers.get("content-type", ""):
        return None
    try:
        body = await request.json()
    except ValueError:
        return None
    return body if isinstance(body, dict) else None


def if_match(request: Request) -> int | None:
    """读取带引号的整数版本；缺失或格式不符返回 None。"""
    value = request.headers.get("if-match", "")
    if value.startswith('"') and value.endswith('"') and value[1:-1].isascii() and value[1:-1].isdigit():
        return int(value[1:-1])
    return None
