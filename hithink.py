"""Read-only A share snapshot and historical-batch adapter. No trading endpoints."""
from datetime import datetime, timedelta, timezone
import json
import math
import os
import re
import time
from urllib.request import Request, build_opener, HTTPRedirectHandler
from urllib.parse import urlencode

CN = timezone(timedelta(hours=8))
SYMBOL = re.compile(r"[0-9]{6}\.(SH|SZ)")
INTERVAL = {"1d": "1d", "1w": "1w", "1M": "1mo"}


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args):
        raise ValueError("unexpected data host")


def api_key():
    return os.getenv("HITHINK_FINANCE_API_KEY") or os.getenv("HITHINK_API_KEY")


def fetch(action, params):
    key = api_key()
    if not key:
        raise KeyError("unconfigured")
    url = "https://fuyao.aicubes.cn/api/a-share/prices/" + action + "?" + urlencode(params)
    request = Request(url, headers={"X-api-key": key, "Accept": "application/json"})
    with build_opener(NoRedirect).open(request, timeout=12) as response:
        payload = json.load(response)
    if payload.get("code") != 0 or not isinstance(payload.get("data"), dict):
        raise ValueError("upstream")
    return payload["data"]


def number(n):
    if type(n) not in (int, float) or not math.isfinite(n) or n <= 0:
        raise ValueError("invalid price")
    return n


def stamp(t):
    if type(t) is not int or not 946684800000 < t <= time.time()*1000+5000:
        raise ValueError("invalid time")
    return t


def quotes(symbols):
    data = fetch("snapshot", {"thscodes": ",".join(symbols)})
    # This is the batch timestamp. It need not equal a security's last trade time.
    ready = stamp(data["timestamp"])
    items = {}
    for b in data["item"]:
        s = b["thscode"]
        if s not in symbols or s in items:
            raise ValueError("invalid batch")
        if b.get("last_price") is None:
            continue
        items[s] = dict(price=number(b["last_price"]), prev=number(b["prev_price"])
                        if b.get("prev_price") else None, t=ready)
    return dict(quotes=items, source="hithink")


def history(symbol, frame):
    now = datetime.now(CN)
    start = now-timedelta(days={"1d": 460, "1w": 1800, "1M": 3600}[frame])
    interval = INTERVAL[frame]
    result = fetch("historical-batch", dict(thscodes=symbol, interval=interval,
                   start=int(start.timestamp()*1000), end=int(now.timestamp()*1000), adjust="none"))
    if result["adjust"] != "none" or result["interval"] != interval:
        raise ValueError("invalid frame")
    (data,) = result["item"]
    if data["thscode"] != symbol:
        raise ValueError("wrong symbol")
    rows = [dict(t=stamp(b["date_ms"]), o=number(b["open_price"]), c=number(b["close_price"]),
                 h=number(b["high_price"]), l=number(b["low_price"]), v=b.get("volume"),
                 closed=True) for b in data["item"]]
    rows.sort(key=lambda b: b["t"])
    if rows:
        rows[-1]["closed"] = False
    return dict(rows=rows[-500:], symbol=symbol, frame=frame, source="hithink")


def route(params, validate):
    if any(len(v) != 1 for v in params.values()):
        return 400, {}
    try:
        if set(params) == {"symbols"}:
            symbols = params["symbols"][0].split(",")
            if not 1 <= len(symbols) <= 20 or not all(SYMBOL.fullmatch(s) for s in symbols):
                return 400, {}
            return 200, quotes(symbols)
        if set(params) == {"symbol", "frame"}:
            s, f = params["symbol"][0], params["frame"][0]
            if SYMBOL.fullmatch(s) and f in INTERVAL:
                result = history(s, f)
                validate(result["rows"])
                return 200, result
        return 400, {}
    except Exception:
        return (502, {"error": "provider"}) if api_key() else (503, {"error": "configuration"})
