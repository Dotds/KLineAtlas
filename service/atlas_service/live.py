"""每个活动图一条组合流。出站前按新事务复核身份、许可、合约和版本。"""

import time, json, asyncio, re
from starlette.responses import StreamingResponse
from websockets.asyncio.client import connect
from websockets.exceptions import WebSocketException
from .market import _authorize, ProviderUnavailable
from .db import transaction
from .sources import FRAMES, now, normalize, number
from .web import api_error


def decode(payload, symbol, frame, tick):
    data = payload["data"]
    if data["s"] != symbol or not now() - 15000 <= int(data["E"]) <= now() + 5000:
        return None
    if data["e"] == "aggTrade":
        t = int(data["T"])
        value = number(data["p"])
        if value <= 0 or not now() - 15000 <= t <= now() + 5000:
            return None
        return {
            "quote": {
                "price": value,
                "t": t,
                "clock": "trade",
                "basis": "last",
                "quality": "push",
            }
        }
    if data["e"] == "kline":
        k = data["k"]
        if k["i"] != frame or k["s"] != symbol:
            return None
        rows, _, _ = normalize(
            [{**k, "end": int(k["T"]) + 1, "closed": k["x"]}], tick, frame, True
        )
        return {"bar": rows[0]}


async def live(request, principal, conn):
    frame = request.query_params.get("frame", "15m")
    if frame not in FRAMES:
        return api_error(request, 422, "frame", "不支持该周期")
    row, error = await _authorize(request, principal, conn, "quote")
    if error:
        return error
    symbol = row["native_symbol"]
    if not (
        row["provider"] == "binance"
        and row["market"] == "perp"
        and re.fullmatch("[A-Z0-9]{2,32}", symbol)
    ):
        return api_error(request, 422, "source", "该来源未开启推送")
    _, denied = await _authorize(request, principal, conn, "bars")
    channels = symbol.lower() + "@aggTrade"
    if not denied:
        channels += "/" + symbol.lower() + "@kline_" + frame

    async def stream():
        from .app import authenticate, AuthFailure

        source = request.app.state.market
        url = "wss://fstream.binance.com/market/stream?streams=" + channels
        try:
            await source.directory_entry(row)
            async with connect(
                url, open_timeout=5, close_timeout=2, max_size=65536, proxy=None
            ) as socket:
                last = 0
                pending = {}
                while True:
                    try:
                        raw = await asyncio.wait_for(socket.recv(), 0.5)
                        decoded = decode(
                            json.loads(raw), symbol, frame, float(row["tick"])
                        )
                        if decoded:
                            pending.update(decoded)
                    except TimeoutError:
                        pass
                    if time.monotonic() - last < (0.45 if pending else 2):
                        continue
                    last = time.monotonic()
                    await source.directory_entry(row)
                    async with transaction(request.app.state.pool) as check:
                        fresh = await authenticate(check, request)
                        if (
                            fresh.authz_version != principal.authz_version
                            or fresh.session_id != principal.session_id
                        ):
                            return
                        for action in ["quote"] if denied else ["quote", "bars"]:
                            item, error = await _authorize(
                                request, fresh, check, action
                            )
                            if (
                                error
                                or item["source_epoch"] != row["source_epoch"]
                                or item["native_symbol"] != symbol
                            ):
                                return
                    if denied:
                        pending.pop("bar", None)
                    if pending:
                        yield (
                            "data: "
                            + json.dumps(
                                {"version": principal.authz_version, **pending}
                            )
                            + "\n\n"
                        )
                        pending.clear()
                    else:
                        yield ": ping\n\n"
        except (
            AuthFailure,
            ProviderUnavailable,
            WebSocketException,
            OSError,
            ValueError,
            TypeError,
            KeyError,
        ):
            return

    return StreamingResponse(
        stream(), media_type="text/event-stream", headers={"X-Accel-Buffering": "no"}
    )
