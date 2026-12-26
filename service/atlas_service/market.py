"""行情接口：先核对本人有效授权，再向行情来源取数。无授权时不连接来源。"""

from __future__ import annotations

from datetime import datetime, timezone

import psycopg
from starlette.responses import JSONResponse

from .authz import allows, effective
from .web import api_error


class ProviderUnavailable(Exception):
    """行情来源未配置或暂时不可用。"""


class UnconfiguredProvider:
    async def quotes(self, instruments: list[str]) -> dict:
        raise ProviderUnavailable("未配置行情来源")

    async def bars(self, instrument: str, frame: str) -> list:
        raise ProviderUnavailable("未配置行情来源")

    async def depth(self, instrument: str) -> dict:
        raise ProviderUnavailable("未配置行情来源")


async def _markets(request, principal, conn):
    """读取本人有效能力；权限数据读不到时返回错误响应。"""
    if principal.role not in ("owner", "member", "admin"):
        return [], None
    try:
        cur = await conn.execute(
            "SELECT provider, market, actions,basis_ref, valid_from, valid_to FROM atlas.site_licenses WHERE site_id = %s AND audience='site' AND verified_at<=clock_timestamp() AND valid_to IS NOT NULL AND trim(basis_ref)<>''",
            (principal.site_id,),
        )
        licenses = await cur.fetchall()
        cur = await conn.execute(
            "SELECT provider, market, instrument_scope, actions, effect, valid_from, valid_to"
            " FROM atlas.grants WHERE site_id = %s AND member_id = %s AND revoked_at IS NULL",
            (principal.site_id, principal.membership_id),
        )
        grants = await cur.fetchall()
    except psycopg.Error:
        if request is None:
            raise
        return None, api_error(request, 503, "authz_unavailable", "暂时无法核对权限。")
    return effective(licenses, grants, datetime.now(timezone.utc)), None


async def capabilities(request, principal, conn):
    markets, error = await _markets(request, principal, conn)
    if error:
        return error
    return JSONResponse(
        {
            "authz_version": principal.authz_version,
            "role": principal.role,
            "markets": markets,
        }
    )


async def instruments(request, principal, conn):
    markets, error = await _markets(request, principal, conn)
    if error:
        return error
    query = request.query_params.get("q", "").strip().upper()
    try:
        limit = min(100, max(1, int(request.query_params.get("limit", "20"))))
        cursor = max(0, int(request.query_params.get("cursor", "0")))
    except ValueError:
        return api_error(request, 400, "invalid_query", "limit 与 cursor 需为整数。")
    pattern = f"%{query}%"
    cur = await conn.execute(
        "SELECT id, provider, market, kind, native_symbol, name, quote_ccy, tick, status FROM atlas.instruments"
        " WHERE status = 'active' AND (upper(native_symbol) LIKE %s OR upper(name) LIKE %s OR upper(id) LIKE %s)"
        " ORDER BY id",
        (pattern, pattern, pattern),
    )
    # 先按授权过滤，再分页；不返回未授权代码，也不返回匹配数量。
    visible = [
        r
        for r in await cur.fetchall()
        if allows(markets, r["provider"], r["market"], "discover", r["id"])
    ]
    page = visible[cursor : cursor + limit]
    return JSONResponse(
        {
            "items": [
                {
                    "id": r["id"],
                    "provider": r["provider"],
                    "market": r["market"],
                    "kind": r["kind"],
                    "native_symbol": r["native_symbol"],
                    "name": r["name"],
                    "quote_ccy": r["quote_ccy"],
                    "tick": float(r["tick"]),
                }
                for r in page
            ],
            "next_cursor": cursor + limit if len(visible) > cursor + limit else None,
        }
    )


async def _authorize(request, principal, conn, action: str):
    """核对某个品种的某项动作。不可用与不存在返回相同的 403，不连接来源。"""
    markets, error = await _markets(request, principal, conn)
    if error:
        return None, error
    instrument_id = request.query_params.get("instrument_id", "")
    cur = await conn.execute(
        "SELECT * FROM atlas.instruments WHERE id = %s AND status = 'active'",
        (instrument_id,),
    )
    row = await cur.fetchone()
    if not row or not allows(
        markets, row["provider"], row["market"], action, row["id"]
    ):
        return None, api_error(
            request,
            403,
            "not_authorized",
            "当前不可用。",
            {"authz_version": principal.authz_version},
        )
    return row, None


async def recheck(request, principal, conn, action):
    from .app import authenticate, AuthFailure

    try:
        fresh = await authenticate(conn, request)
    except AuthFailure:
        return api_error(request, 401, "session_locked", "会话已失效")
    if (
        fresh.authz_version != principal.authz_version
        or fresh.session_id != principal.session_id
    ):
        return api_error(request, 403, "changed", "授权已变化")
    _, error = await _authorize(request, fresh, conn, action)
    return error


async def read_data(provider, row, action, frame="15m", before=None):
    if hasattr(provider, "read"):
        return await provider.read(row, action, frame, before)
    if action == "bars":
        return {"bars": await provider.bars(row["id"], frame)}
    if action == "quote":
        return (await provider.quotes([row["id"]]))[row["id"]]
    return await provider.depth(row["id"])


async def market_request(request, principal, conn):
    from .sources import FRAMES, trading
    from .private import Private

    action = request.url.path.rsplit("/", 1)[1]
    if action == "quotes":
        action = "quote"
    row, error = await _authorize(request, principal, conn, action)
    if error:
        return error
    frame = request.query_params.get("frame", "15m")
    before = request.query_params.get("before", "")
    if frame not in FRAMES or (
        before and not (before.isascii() and before.isdigit() and len(before) <= 14)
    ):
        return api_error(request, 422, "invalid", "周期或时间无效")
    try:
        data = await read_data(
            request.app.state.market,
            row,
            action,
            frame,
            int(before) if before else None,
        )
    except ProviderUnavailable as failure:
        return api_error(request, 503, "provider_unavailable", str(failure))
    session = await trading(Private(conn, principal, []), row)
    error = await recheck(request, principal, conn, action)
    if error:
        return error
    response = {
        "authz_version": principal.authz_version,
        "instrument_id": row["id"],
        "session": session,
    }
    if action == "bars":
        response.update(frame=frame, **data)
    if action == "quote":
        response["quotes"] = {row["id"]: data}
    if action == "depth":
        response["depth"] = data
    return JSONResponse(response)
