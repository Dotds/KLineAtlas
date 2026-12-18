"""All tests use simulated provider responses and no private keys."""
from datetime import datetime, timezone
from io import BytesIO
from types import SimpleNamespace
import json
import os
import sys
import unittest
from unittest.mock import patch, Mock
import server


class GatewayTests(unittest.TestCase):
    def test_parameters(self):
        for bad in ["", "symbol=AAPL.US&frame=2m", "symbol=x&frame=1m",
                    "symbol=700.HK&frame=1m&frame=1h", "symbol=XAU_USD&frame=1m&url=x"]:
            self.assertEqual(server.query_bars(bad)[0], 400)

    @patch.dict(os.environ, {}, clear=True)
    def test_missing_configuration(self):
        for symbol in ["AAPL.US", "600519.SH", "300750.SZ", "700.HK", "XAU_USD"]:
            self.assertEqual(server.query_bars("symbol="+symbol+"&frame=1m")[0], 503)

    @patch("server.stock_bars", side_effect=Exception("private upstream"))
    def test_upstream_errors(self, fake):
        self.assertEqual(server.query_bars("symbol=AAPL.US&frame=5m"), (502, {"error": "provider"}))

    @patch("server.required", return_value=["111-000", "fixture"])
    def test_gold_contract(self, _):
        bar = {"time": "2025-01-01T00:00:00.000000000Z", "complete": False,
               "mid": {"o": "101", "h": "103", "l": "98", "c": "99"}}
        for frame, (_, period) in server.FRAMES.items():
            data = dict(instrument="XAU_USD", granularity=period, candles=[bar])
            with patch("server.urlopen", return_value=BytesIO(json.dumps(data).encode())) as get:
                code, payload = server.query_bars("symbol=XAU_USD&frame="+frame)
                self.assertEqual(code, 200)
                self.assertIn("granularity="+period, get.call_args.args[0].full_url)
                self.assertEqual(payload["rows"], [dict(t=1735689600000, o=101, h=103, l=98, c=99,
                                                        closed=False, v=None)])

    @patch("server.required", return_value=["fixture"]*3)
    @patch("server._context", None)
    def test_stock_contract(self, _):
        sdk = Mock()
        sdk.QuoteContext.return_value.candlesticks.return_value = [
            SimpleNamespace(open=10, high=12, low=9, close=11, volume=0,
                            timestamp=datetime(2025, 1, i, tzinfo=timezone.utc)) for i in [2, 1]]
        with patch.dict(sys.modules, {"longbridge.openapi": sdk}):
            for frame, (period, _) in server.FRAMES.items():
                status, payload = server.query_bars("symbol=700.HK&frame="+frame)
                self.assertEqual(status, 200)
                self.assertEqual([r["closed"] for r in payload["rows"]], [True, False])
                sdk.QuoteContext.return_value.candlesticks.assert_called_with(
                    "700.HK", getattr(sdk.Period, period), 500, sdk.AdjustType.NoAdjust, sdk.TradeSessions.Intraday)

    def test_reject_bad_series(self):
        b = dict(t=1735689600000, o=1, h=2, l=1, c=2, v=None, closed=True)
        for bad in ([], [b, b], [dict(b, l=2)], [dict(b, v=-1)], [dict(b, h=float("inf"))]):
            with self.assertRaises(ValueError):
                server.validate(bad)

    def test_static_and_local_scope(self):
        def request(path, **headers):
            h = object.__new__(server.Handler)
            h.server = SimpleNamespace(server_port=8080)
            h.headers = {"Host": "localhost:8080", **headers}
            h.path = path
            h.reply = lambda status, *args: status
            return h.do_GET()
        for name in server.STATIC:
            self.assertEqual(request("/"+name), 200)
        self.assertEqual(request("/server.py"), 404)
        self.assertEqual(request("/", Host="example.invalid"), 403)
        self.assertEqual(request("/", Origin="https://example.invalid"), 403)
        self.assertEqual(request("/api/bars"), 400)
