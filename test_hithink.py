import unittest
from unittest.mock import patch
import hithink as H
import server

S = "600519.SH"
T = 1735689600000


class HithinkTests(unittest.TestCase):
    @patch.dict("os.environ", {}, clear=True)
    def test_no_auth_and_validation(self):
        for bad in ({"symbols":["AAPL.US"]}, {"symbol":[S], "frame":["1m"]},
                    {"symbols":[",".join([S]*21)]}, {"symbols":[S, S]}):
            self.assertEqual(H.route(bad, server.validate)[0], 400)
        self.assertEqual(H.route({"symbols":[S]}, server.validate)[0], 503)

    @patch.dict("os.environ", {"HITHINK_API_KEY": "old-name"}, clear=True)
    def test_official_key_name_and_legacy_configuration(self):
        self.assertEqual(H.api_key(), "old-name")
        with patch.dict("os.environ", {"HITHINK_FINANCE_API_KEY": "current-name"}):
            self.assertEqual(H.api_key(), "current-name")

    @patch("hithink.fetch")
    def test_wave(self, fetch):
        fetch.return_value = {"timestamp":T, "item":[{"thscode":S,"prev_price":8,"last_price":9}]}
        self.assertEqual(H.quotes([S])["quotes"][S], {"t":T,"price":9,"prev":8})
        with self.assertRaises(ValueError):
            H.quotes(["000001.SZ"])

    @patch("hithink.fetch")
    def test_month_and_open_bar(self, fetch):
        def b(t):
            return dict(date_ms=t, open_price=9, close_price=10, low_price=8, high_price=10, volume=None)
        fetch.return_value = {"interval":"1mo","adjust":"none","item":[{"thscode":S,"item":[b(T),b(T-2678400000)]}]}
        status, data = H.route({"symbol":[S],"frame":["1M"]},server.validate)
        self.assertEqual(status, 200)
        self.assertEqual([v["closed"] for v in data["rows"]], [True, False])
        self.assertEqual(fetch.call_args.args[1]["adjust"], "none")
        with self.assertRaises(ValueError):
            H.history(S,"1w")
