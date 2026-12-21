"""只读行情。价格时间取自来源。用户输入不能选择网络主机、交易所或凭据。"""

import asyncio, math, os, time
from datetime import datetime, timezone, timedelta
from zoneinfo import ZoneInfo
from collections import deque, defaultdict
import httpx2 as http
from .market import ProviderUnavailable

FRAMES = {
    "1m": 60,
    "5m": 300,
    "15m": 900,
    "30m": 1800,
    "1h": 3600,
    "4h": 14400,
    "1d": 86400,
    "1w": 604800,
    "1M": 0,
}
FAPI = "https://fapi.binance.com/fapi/v1/"


def now():
    return time.time_ns() // 1000000


def number(v):
    f = float(v)
    if not math.isfinite(f):
        raise ValueError()
    return f


def normalize(rows, step, frame, continuous):
    merged = {}
    conflict = False
    for x in rows:
        t, end = int(x["t"]), int(x["end"])
        o, h, l, c = (number(x[k]) for k in "ohlc")
        volume = None if x.get("v") is None else number(x["v"])
        if not (
            0 < t < end
            and 0 < l <= min(o, c) <= max(o, c) <= h
            and (volume is None or volume >= 0)
        ):
            raise ValueError()
        row = dict(
            t=t,
            end=end,
            o=o,
            h=h,
            l=l,
            c=c,
            v=volume,
            closed=end <= now() and x.get("closed", True) is True,
        )
        old = merged.get(t)
        if old and old["closed"] and abs(old["c"] - c) > step + 1e-10:
            conflict = True
        merged[t] = row
    ordered = [merged[t] for t in sorted(merged)]
    if not ordered or len(ordered) > 1000:
        raise ValueError()
    gaps = (
        sum(a["end"] != b["t"] for a, b in zip(ordered, ordered[1:]))
        if continuous
        else 0
    )
    return ordered, ("disputed" if conflict else "gap" if gaps else "ok"), gaps


async def trading(db, r):
    if r["provider"] == "binance":
        return "contract"
    venue = r["venue"]
    zone = ZoneInfo("Asia/Hong_Kong" if venue == "XHKG" else "Asia/Shanghai")
    dt = datetime.now(zone)
    day = await db.one(
        "SELECT sessions FROM atlas.calendar WHERE venue=%s AND day=%s",
        (venue, dt.date()),
    )
    if not day:
        return "unknown"
    minute = dt.strftime("%H:%M")
    return next(
        (
            s.get("state", "open")
            for s in day["sessions"]
            if s["start"] <= minute < s["end"]
        ),
        "closed",
    )


class Sources:
    def __init__(self):
        self.directory = {}
        self.refresh = 0
        self.samples = defaultdict(lambda: deque(maxlen=2000))
        self.lock = asyncio.Lock()
        self.limit = asyncio.Semaphore(6)
        self.blocked = {}
        self.client = None

    async def close(self):
        if self.client:
            await self.client.aclose()

    async def get(self, url, params, headers=None):
        if time.monotonic() < self.blocked.get(url, 0):
            raise ProviderUnavailable("来源限流，稍后重试")
        async with self.limit:
            if self.client is None:
                self.client = http.AsyncClient(
                    timeout=4, follow_redirects=False, trust_env=False
                )
            res = await self.client.get(url, params=params, headers=headers or {})
            if res.status_code in (429, 418):
                delay = res.headers.get("Retry-After", "")
                self.blocked[url] = time.monotonic() + max(
                    5, int(delay) if delay.isdigit() else 60
                )
                raise ProviderUnavailable("来源限流，稍后重试")
            res.raise_for_status()
            return res.json()

    async def directory_entry(self, r):
        async with self.lock:
            if self.refresh < time.monotonic():
                data = await self.get(FAPI + "exchangeInfo", {})
                self.directory = {x["symbol"]: x for x in data["symbols"]}
                self.refresh = time.monotonic() + 60
            s = self.directory.get(r["native_symbol"])
            if (
                not s
                or s["status"] != "TRADING"
                or s["contractType"] not in ("PERPETUAL", "TRADIFI_PERPETUAL")
                or s["quoteAsset"] != "USDT"
                or str(s["onboardDate"]) != r["source_epoch"]
                or r["kind"] != "perpetual"
            ):
                raise ProviderUnavailable("合约状态或上市批次尚待核对")
            if float(
                next(
                    x["tickSize"]
                    for x in s["filters"]
                    if x["filterType"] == "PRICE_FILTER"
                )
            ) != float(r["tick"]):
                raise ProviderUnavailable("合约步长已变更")

    async def fetch(self, r, action, frame="15m", before=None):
        symbol = r["native_symbol"]
        crypto = r["provider"] == "binance" and r["market"] == "perp"
        if crypto:
            await self.directory_entry(r)
            if action == "bars":
                params = {"symbol": symbol, "interval": frame, "limit": 500}
                if before:
                    params["endTime"] = before - 1
                raw = await self.get(FAPI + "klines", params)
                return {
                    "bars": [
                        dict(
                            t=x[0], o=x[1], h=x[2], l=x[3], c=x[4], v=x[5], end=x[6] + 1
                        )
                        for x in raw
                    ]
                }
            if action == "quote":
                data = await self.get(FAPI + "trades", {"symbol": symbol, "limit": 1})
                return {
                    "price": data[-1]["price"],
                    "t": data[-1]["time"],
                    "clock": "trade",
                    "basis": "last",
                }
            data = await self.get(FAPI + "depth", {"symbol": symbol, "limit": 5})
            return {
                "t": data["T"],
                "bids": data["bids"],
                "asks": data["asks"],
                "clock": "book",
            }
        gateway = os.getenv("ATLAS_STOCK_GATEWAY", "")
        token = os.getenv("ATLAS_STOCK_TOKEN", "")
        if (
            r["market"] not in ("cn", "hk")
            or r["venue"] not in ("XSHG", "XSHE", "XHKG")
            or not gateway.startswith("https://")
            or not token
        ):
            raise ProviderUnavailable("未配置获准的股票行情服务")
        payload = await self.get(
            gateway.rstrip("/") + "/" + action,
            {
                "provider": r["provider"],
                "venue": r["venue"],
                "symbol": symbol,
                "frame": frame,
                "before": before or "",
                "epoch": r["source_epoch"],
            },
            {"Authorization": "Bearer " + token},
        )
        if payload["instrument_id"] != r["id"]:
            raise ValueError()
        return payload

    async def read(self, r, action, frame="15m", before=None):
        start = now()
        source = r["provider"]
        samples = self.samples[(source, r["market"], action)]
        try:
            raw = await asyncio.wait_for(
                self.fetch(r, action, frame, before), timeout=8
            )
            if action == "bars":
                rows, state, gaps = normalize(
                    raw["bars"], float(r["tick"]), frame, source == "binance"
                )
                if before:
                    rows = [x for x in rows if x["end"] <= before]
                if not rows:
                    raise ProviderUnavailable("没有更早的历史")
                if source != "binance" and state == "ok":
                    if raw.get("complete") is not True:
                        state = "unknown"
                    elif raw.get("delay_ms", 0) > 0:
                        state = "delayed"
                if not before and rows[-1]["end"] < now() - 15000 and state == "ok":
                    state = "stale"
                result = dict(bars=rows, quality=state, missing=gaps, clock="open")
            else:
                t = int(raw["t"])
                if (
                    t <= 0
                    or t > now() + 5000
                    or raw["clock"]
                    not in (
                        ("trade", "batch") if action == "quote" else ("book", "batch")
                    )
                    or raw.get("delay_ms", 0) < 0
                ):
                    raise ValueError()
                state = (
                    "delayed"
                    if raw.get("delay_ms", 0) > 0
                    else "stale"
                    if now() - t > (15000 if source == "binance" else 90000)
                    else "snapshot"
                )
                result = dict(t=t, clock=raw["clock"], quality=state)
                if action == "quote":
                    if raw["basis"] != "last" or number(raw["price"]) <= 0:
                        raise ValueError()
                    result.update(price=number(raw["price"]), basis="last")
                else:
                    for side in ("bids", "asks"):
                        result[side] = [
                            [number(p), number(v)] for p, v in raw[side][:5]
                        ]
            result.update(
                source=source,
                venue=r["venue"],
                kind=r["kind"],
                currency=r["quote_ccy"],
                received_at=now(),
            )
            samples.append((now(), now() - start, result.get("missing", 0), state))
            return result
        except (
            ValueError,
            KeyError,
            TypeError,
            StopIteration,
            IndexError,
            RuntimeError,
            OverflowError,
            http.HTTPError,
            TimeoutError,
            ProviderUnavailable,
        ) as exc:
            samples.append((now(), now() - start, 1, "offline"))
            if isinstance(exc, ProviderUnavailable):
                raise
            raise ProviderUnavailable("来源中断或数据未通过校验") from None

    def report(self):
        result = []
        for key, s in self.samples.items():
            if not s:
                continue
            times = sorted(v[1] for v in s)
            minutes = defaultdict(list)
            for t, _, _, state in s:
                minutes[t // 60000].append(state in ("snapshot", "ok"))
            result.append(
                dict(
                    provider=key[0],
                    market=key[1],
                    action=key[2],
                    samples=len(s),
                    missing=sum(v[2] for v in s),
                    healthy_minutes=sum(all(x) for x in minutes.values()),
                    observed_minutes=len(minutes),
                    request_ms=[
                        times[math.ceil(len(times) * p) - 1] for p in (0.5, 0.95, 0.99)
                    ],
                )
            )
        return result
