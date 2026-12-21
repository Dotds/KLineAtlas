"""KLineAtlas single-user localhost server. No accounts, orders or write endpoints."""
import json
import hithink
import math
import os
import re
import threading
import time
from datetime import datetime
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlencode, urlsplit
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parent
STATIC = ("index.html", "style.css", "app.js", "feeds.js", "catalog.js", "instruments.js", "perps.js", "engine.js", "studies.js", "chart.js", "market.js", "monitor.js", "terminal.js")
FRAMES = {"1m": ("Min_1", "M1"), "5m": ("Min_5", "M5"), "15m": ("Min_15", "M15"),
          "30m": ("Min_30", "M30"), "1h": ("Min_60", "H1"), "4h": ("Min_240", "H4"),
          "1d": ("Day", "D"), "1w": ("Week", "W"), "1M": ("Month", "M")}
STOCK = re.compile(r"(?:[A-Z]{1,6}(?:-[A-Z])?\.US|[0-9]{1,5}\.HK|[0-9]{6}\.(?:SH|SZ))")
LOCK = threading.Lock()
_context = None


class Unconfigured(Exception):
    pass


def required(*names):
    values = [os.environ.get(n, "") for n in names]
    if not all(values):
        raise Unconfigured
    return values


def stock_bars(symbol, frame):
    global _context
    keys = required("LONGBRIDGE_APP_KEY", "LONGBRIDGE_APP_SECRET", "LONGBRIDGE_ACCESS_TOKEN")
    from longbridge.openapi import Config, QuoteContext, Period, AdjustType, TradeSessions
    if _context is None:
        _context = QuoteContext(Config.from_apikey(*keys, enable_print_quote_packages=False))
    period = getattr(Period, FRAMES[frame][0])
    candles = _context.candlesticks(symbol, period, 500, AdjustType.NoAdjust, TradeSessions.Intraday)
    rows = [dict(t=int(b.timestamp.timestamp()*1000), o=float(b.open), h=float(b.high),
                 l=float(b.low), c=float(b.close), v=float(b.volume), closed=True) for b in candles]
    rows.sort(key=lambda x: x["t"])
    # The latest provider bar has no reliable final flag, even on a holiday.
    if rows:
        rows[-1]["closed"] = False
    return rows


def gold_bars(frame):
    account, token = required("OANDA_ACCOUNT_ID", "OANDA_PRACTICE_TOKEN")
    if not re.fullmatch(r"[0-9-]+", account):
        raise Unconfigured
    granularity = FRAMES[frame][1]
    query = urlencode({"price": "M", "granularity": granularity, "count": 500})
    url = f"https://api-fxpractice.oanda.com/v3/accounts/{account}/instruments/XAU_USD/candles?{query}"
    request = Request(url, headers={"Authorization": "Bearer "+token, "Accept": "application/json"})
    with urlopen(request, timeout=12) as response:
        data = json.load(response)
    if data["instrument"] != "XAU_USD" or data["granularity"] != granularity:
        raise ValueError
    return [dict(t=int(datetime.fromisoformat(b["time"]).timestamp()*1000),
                 **{k: float(b["mid"][k]) for k in "ohlc"}, v=None, closed=b["complete"])
            for b in data["candles"]]


def validate(rows):
    prev = 0
    if not 0 < len(rows) <= 500:
        raise ValueError
    for i, b in enumerate(rows):
        if (not prev < b["t"] <= time.time()*1000+5000 or type(b["closed"]) is not bool
                or (not b["closed"] and i != len(rows)-1)
                or not all(math.isfinite(b[k]) and b[k] > 0 for k in "ohlc")
                or not b["l"] <= min(b["o"], b["c"]) <= max(b["o"], b["c"]) <= b["h"]
                or (b["v"] is not None and (not math.isfinite(b["v"]) or b["v"] < 0))):
            raise ValueError
        prev = b["t"]
    return rows


def query_bars(query):
    params = parse_qs(query, keep_blank_values=True)
    if set(params) != {"symbol", "frame"} or any(len(v) != 1 for v in params.values()):
        return 400, {"error": "query"}
    symbol, frame = params["symbol"][0], params["frame"][0]
    if frame not in FRAMES or (symbol != "XAU_USD" and not STOCK.fullmatch(symbol)):
        return 400, {"error": "unsupported"}
    if not LOCK.acquire(blocking=False):
        return 429, {"error": "busy"}
    try:
        bars = gold_bars(frame) if symbol == "XAU_USD" else stock_bars(symbol, frame)
        return 200, {"symbol": symbol, "frame": frame, "rows": validate(bars)}
    except (Unconfigured, ImportError):
        return 503, {"error": "configuration"}
    except Exception:
        # No upstream response, URL or exception should include private details in client output.
        return 502, {"error": "provider"}
    finally:
        LOCK.release()


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def reply(self, code, body, mime="application/json"):
        self.send_response(code)
        self.send_header("Content-Type", mime+"; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("X-Frame-Options", "DENY")
        self.send_header("Cross-Origin-Resource-Policy", "same-origin")
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        port = self.server.server_port
        if (self.headers.get("Host") not in (f"127.0.0.1:{port}", f"localhost:{port}")
                or self.headers.get("Sec-Fetch-Site", "none") not in ("none", "same-origin")
                or self.headers.get("Origin", "http://"+self.headers["Host"]) != "http://"+self.headers["Host"]):
            return self.reply(403, b"{}")
        url = urlsplit(self.path)
        if url.path == "/api/hithink":
            status, result = hithink.route(parse_qs(url.query, keep_blank_values=True), validate)
            return self.reply(status, json.dumps(result, allow_nan=False).encode())
        if url.path == "/api/bars":
            status, result = query_bars(url.query)
            return self.reply(status, json.dumps(result, allow_nan=False).encode())
        name = "index.html" if url.path == "/" else url.path[1:]
        if name not in STATIC:
            return self.reply(404, b"{}")
        mime = {"html": "text/html", "css": "text/css", "js": "text/javascript", "csv": "text/csv"}
        return self.reply(200, (ROOT / name).read_bytes(), mime[name.split(".")[-1]])


if __name__ == "__main__":
    port = int(os.getenv("ATLAS_PORT", "8080"))
    with ThreadingHTTPServer(("127.0.0.1", port), Handler) as server:
        print(f"KLineAtlas http://127.0.0.1:{port}  (Ctrl+C to stop)", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
