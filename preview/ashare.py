"""Single-user, same-origin Longbridge reader. Only QuoteContext is imported."""
import argparse
import getpass
import json
import math
import os
import re
import threading
import time
from datetime import datetime, timedelta, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from queue import Empty, Full, Queue
from urllib.parse import parse_qs, urlsplit
from zipfile import ZipFile

HERE = Path(__file__).resolve().parent
CN = timezone(timedelta(hours=8))
FRAMES = {"1m": "Min_1", "5m": "Min_5", "15m": "Min_15", "30m": "Min_30",
          "1h": "Min_60", "1d": "Day"}
SYMBOL = re.compile(r"(?:000001\.SH|000688\.SH|39900[16]\.SZ|(?:60[0135]|68[89])[0-9]{3}\.SH|(?:00[0123]|30[01])[0-9]{3}\.SZ)")
KEYS = ("LONGBRIDGE_APP_KEY", "LONGBRIDGE_APP_SECRET", "LONGBRIDGE_ACCESS_TOKEN")
SLOTS = threading.BoundedSemaphore(3)


class SetupError(Exception):
    pass


def config():
    keys = [os.getenv(key) for key in KEYS]
    if not all(keys):
        raise SetupError("credentials")
    try:
        import longbridge.openapi as sdk
    except ImportError:
        raise SetupError("sdk") from None
    return sdk, sdk.Config.from_apikey(*keys, enable_print_quote_packages=False)


def stamp(ts):
    # The Python SDK may supply a naive datetime in the host's local timezone.
    value = int(ts.timestamp() * 1000)
    if not 0 < value <= time.time() * 1000 + 5000:
        raise ValueError
    return value


def quote(value, normal, pushed):
    price = float(value.last_done)
    if not math.isfinite(price) or price <= 0:
        raise ValueError
    return dict(price=price, t=stamp(value.timestamp), normal=value.trade_status == normal,
                pushed=pushed)


def candle(b, frame, confirmed):
    start = stamp(b.timestamp)
    date = datetime.fromtimestamp(start / 1000, CN)
    if frame == "1d":
        start = int(date.replace(hour=9, minute=30, second=0, microsecond=0).timestamp() * 1000)
        end = start + 330 * 60000
    else:
        minutes = 60 if frame == "1h" else int(frame[:-1])
        offset = date.hour * 60 + date.minute
        base = 570 if offset < 720 else 780
        if not 0 <= offset - base < 120 or (offset - base) % minutes or start % 60000:
            raise ValueError
        end = start + minutes * 60000
    o, h, l, c, v = (float(getattr(b, k)) for k in ("open", "high", "low", "close", "volume"))
    if (not all(map(math.isfinite, (o, h, l, c, v))) or v < 0 or
            not 0 < l <= min(o, c) <= max(o, c) <= h or start > time.time() * 1000 + 5000):
        raise ValueError
    return dict(t=start, end=end, o=o, h=h, l=l, c=c, v=v, closed=bool(confirmed))


def history(values, frame):
    if not 1 <= len(values) <= 1000:
        raise ValueError
    rows = [candle(b, frame, False) for b in values[-500:]]
    for a, b in zip(rows, rows[1:]):
        if a["end"] > b["t"]:
            raise ValueError
        a["closed"] = True
    return rows


def stream(symbol, frame):
    sdk, cfg = config()
    ctx = sdk.QuoteContext(cfg)
    period, normal = getattr(sdk.Period, FRAMES[frame]), sdk.TradeStatus.Normal
    events, overflow = Queue(128), threading.Event()

    def put(value):
        try:
            events.put_nowait(value)
        except Full:
            overflow.set()

    def on_quote(code, event):
        if code == symbol:
            put(("quote", event))

    def on_bar(code, event):
        if code == symbol and event.period == period:
            put(("bar", event))

    ctx.set_on_quote(on_quote)
    ctx.set_on_candlestick(on_bar)
    quotes = bars = False
    try:
        ctx.subscribe([symbol], [sdk.SubType.Quote])
        quotes = True
        initial = ctx.subscribe_candlesticks(symbol, period)
        bars = True
        snap = ctx.quote([symbol])
        if len(snap) != 1 or snap[0].symbol != symbol:
            raise ValueError
        yield dict(rows=history(initial, frame), quote=quote(snap[0], normal, False))
        while not overflow.is_set():
            try:
                kind, event = events.get(timeout=2)
            except Empty:
                yield {}  # Heartbeat only. Never advance the exchange clock.
                continue
            if kind == "quote":
                yield dict(quote=quote(event, normal, True))
            else:
                yield dict(bar=candle(event.candlestick, frame, event.is_confirmed))
        raise ValueError("slow reader")
    finally:
        # Independent cleanup even when only one of the subscriptions succeeded.
        try:
            if bars:
                ctx.unsubscribe_candlesticks(symbol, period)
        finally:
            if quotes:
                ctx.unsubscribe([symbol], [sdk.SubType.Quote])


def parameters(query):
    args = parse_qs(query, keep_blank_values=True)
    if set(args) != {"symbol", "frame"} or any(len(v) != 1 for v in args.values()):
        return None
    symbol, frame = args["symbol"][0], args["frame"][0]
    if SYMBOL.fullmatch(symbol) and frame in FRAMES:
        return symbol, frame


def assets():
    with ZipFile(HERE / "KLineAtlas-Desk.zip") as archive:
        files = {"/" + n: archive.read(n) for n in archive.namelist()
                 if re.fullmatch(r"[a-z-]+\.(?:html|css|js)", n)}
    files["/"] = files["/index.html"] = files["/index.html"].replace(
        b'<html lang="zh-CN">', b'<html lang="zh-CN" data-ashare="local">', 1)
    return files


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def headers_for(self, status, mime):
        self.send_response(status)
        self.send_header("Content-Type", mime + "; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("X-Frame-Options", "DENY")
        self.send_header("Cross-Origin-Resource-Policy", "same-origin")
        self.end_headers()

    def do_GET(self):
        host = "127.0.0.1:" + str(self.server.server_port)
        path = urlsplit(self.path)
        if (self.headers.get("Host") != host or
                self.headers.get("Origin", "http://" + host) != "http://" + host or
                self.headers.get("Sec-Fetch-Site", "none") not in ("none", "same-origin")):
            return self.headers_for(403, "text/plain")
        if path.path == "/cn/stream":
            args = parameters(path.query)
            if not args or self.headers.get("Accept") != "text/event-stream":
                return self.headers_for(400, "text/plain")
            return self.send_stream(*args)
        if path.path not in self.server.assets:
            return self.headers_for(404, "text/plain")
        self.headers_for(200, "text/javascript" if path.path.endswith(".js") else
                         "text/css" if path.path.endswith(".css") else "text/html")
        self.wfile.write(self.server.assets[path.path])

    def send_stream(self, symbol, frame):
        self.connection.settimeout(8)
        self.headers_for(200, "text/event-stream")

        def send(**data):
            payload = json.dumps(dict(symbol=symbol, frame=frame, **data), allow_nan=False)
            self.wfile.write(b"data: " + payload.encode() + b"\n\n")
            self.wfile.flush()

        if not SLOTS.acquire(blocking=False):
            return send(error="busy")
        try:
            feed = stream(symbol, frame)
            try:
                send(loading=True)
                for data in feed:
                    send(**data)
            finally:
                feed.close()
        except (BrokenPipeError, ConnectionResetError, TimeoutError):
            return
        except SetupError as e:
            send(error=e.args[0])
        except Exception:
            send(error="provider")
        finally:
            SLOTS.release()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--prompt", action="store_true", help="在本机终端隐藏输入长桥凭据")
    if parser.parse_args().prompt:
        for key in KEYS:
            if not os.getenv(key):
                os.environ[key] = getpass.getpass(key + "（不回显） ")
    with ThreadingHTTPServer(("127.0.0.1", 8765), Handler) as server:
        server.assets = assets()
        print("烛图 · 本机只读 http://127.0.0.1:8765  (Ctrl+C 退出)", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
