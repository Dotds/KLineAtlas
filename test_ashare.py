"""Offline contract checks. No API key, network or market account required."""
import io
import os
import unittest
from datetime import datetime
from types import SimpleNamespace as Obj
from unittest.mock import Mock, patch
from preview import ashare as cn


def bar(hour=9, minute=30, **kwargs):
    return Obj(**dict(dict(timestamp=datetime(2025, 1, 2, hour, minute, tzinfo=cn.CN),
                           open=7, high=9, low=6, close=8, volume=10), **kwargs))


class Reader(unittest.TestCase):
    def test_identity(self):
        for code in ("000001.SH", "000001.SZ", "000688.SH", "399001.SZ", "399006.SZ", "603728.SH"):
            for frame in cn.FRAMES:
                self.assertEqual(cn.parameters(f"symbol={code}&frame={frame}"), (code, frame))
        for query in ("symbol=BTCUSDT&frame=1m", "symbol=603728.SZ&frame=1m",
                      "symbol=000001.SH&frame=4h", "symbol=000001.SH&frame=1m&frame=1d",
                      "symbol=000001.SH&frame=1m&token=test"):
            self.assertIsNone(cn.parameters(query))

    def test_sessions(self):
        rows = cn.history([bar(11, 15), bar(13, 0)], "15m")
        self.assertEqual([r["closed"] for r in rows], [True, False])
        self.assertEqual(rows[1]["t"] - rows[0]["end"], 90*60000)
        day = cn.candle(bar(0, 0), "1d", False)
        self.assertEqual(day["end"] - day["t"], 330*60000)
        for values in ([bar(12, 0)], [bar(9, 35)], [bar(), bar()], [bar(high=5)],
                       [bar(volume=-1)], [bar(open=float("inf"))], []):
            with self.assertRaises(ValueError):
                cn.history(values, "15m")

    def test_subscription_and_cleanup(self):
        code = "000001.SH"
        sdk = Mock()
        ctx = sdk.QuoteContext.return_value
        ctx.subscribe_candlesticks.return_value = [bar()]
        q = Obj(symbol=code, timestamp=bar().timestamp, trade_status=sdk.TradeStatus.Normal, last_done=8)
        ctx.quote.return_value = [q]
        with patch.object(cn, "config", return_value=(sdk, None)):
            feed = cn.stream(code, "15m")
            initial = next(feed)
            self.assertFalse(initial["quote"]["pushed"])
            push = ctx.set_on_quote.call_args.args[0]
            update = ctx.set_on_candlestick.call_args.args[0]
            push("000001.SZ", None)
            update(code, Obj(period=sdk.Period.Day))
            push(code, q)
            update(code, Obj(period=sdk.Period.Min_15, candlestick=bar(), is_confirmed=True))
            self.assertTrue(next(feed)["quote"]["pushed"])
            self.assertTrue(next(feed)["bar"]["closed"])
            feed.close()
            ctx.unsubscribe.assert_called_once_with([code], [sdk.SubType.Quote])
            ctx.unsubscribe_candlesticks.assert_called_once_with(code, sdk.Period.Min_15)
            ctx.quote.return_value = [Obj(symbol="000001.SZ")]
            with self.assertRaises(ValueError):
                next(cn.stream(code, "15m"))
            self.assertEqual(ctx.unsubscribe.call_count, 2)

    def request(self, path="/cn/stream?symbol=603728.SH&frame=1m", **headers):
        handler = object.__new__(cn.Handler)
        handler.server = Obj(server_port=8765, assets={})
        handler.headers = {"Host":"127.0.0.1:8765", "Accept":"text/event-stream", **headers}
        handler.headers_for = Mock()
        handler.path = path
        handler.connection = Mock()
        handler.wfile = io.BytesIO()
        handler.do_GET()
        return handler.headers_for.call_args.args[0], handler.wfile.getvalue()

    def test_private_scope(self):
        for headers in ({"Host":"other"}, {"Origin":"https://invalid.example"},
                        {"Sec-Fetch-Site":"cross-site"}):
            self.assertEqual(self.request(**headers)[0], 403)
        self.assertEqual(self.request(Accept="text/html")[0], 400)
        self.assertEqual(self.request("/ashare.py")[0], 404)
        self.assertEqual(self.request("/api/orders")[0], 404)

    def test_no_secret_or_fallback(self):
        with patch.dict(os.environ, {}, clear=True):
            data = self.request()[1]
            self.assertIn(b'"error": "credentials"', data)
            self.assertNotIn(b'"quote"', data)
        with patch.object(cn, "config", side_effect=ValueError("sensitive")):
            data = self.request()[1]
            self.assertIn(b'"error": "provider"', data)
            self.assertNotIn(b"sensitive", data)
