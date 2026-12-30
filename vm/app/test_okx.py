"""Synthetic tests only. Run with python3 -I -B test_okx.py."""

import base64
import contextlib
import hashlib
import hmac
import importlib.util
import io
import json
import os
from pathlib import Path
import ssl
import stat
import unittest
from unittest import mock


spec = importlib.util.spec_from_file_location("atlas_okx", Path(__file__).with_name("okx.py"))
okx = importlib.util.module_from_spec(spec)
spec.loader.exec_module(okx)

KEYS = dict(api_key="SYNTHETIC-KEY", secret_key="SYNTHETIC-SECRET",
            passphrase="SYNTHETIC-PASS", demo=False)
ROW = dict(instType="SWAP", instId="ABC-USDT-SWAP", pos="2", posSide="net",
           avgPx="1.1", markPx="1", upl="-0.2", lever="3", mgnMode="cross")


def reply(data=None, *, status=200, raw=None, code="0"):
    response = mock.MagicMock(status=status, length=0)
    response.__enter__.return_value = response
    if raw is None:
        raw = json.dumps(dict(code=code, data=data, msg="SENSITIVE-MESSAGE")).encode()
    response.read.return_value = raw
    return response


class ClientTests(unittest.TestCase):
    def setUp(self):
        # Never open any credential path, use system trust files, or create a socket.
        stack = contextlib.ExitStack()
        self.addCleanup(stack.close)
        patch = stack.enter_context
        self.https = patch(mock.patch.object(okx.http.client, "HTTPSConnection"))
        patch(mock.patch.object(ssl.SSLContext, "load_default_certs"))
        patch(mock.patch.object(os, "environ", {"ATLAS_CONFIG_DIR": "/fake/conf"}))
        self.open = patch(mock.patch.object(os, "open", return_value=100))
        patch(mock.patch.object(os, "close"))
        patch(mock.patch.object(os, "fdopen", side_effect=self.fake_file))
        self.info = mock.Mock(st_mode=stat.S_IFREG | 0o600, st_uid=os.geteuid(), st_nlink=1)
        patch(mock.patch.object(os, "fstat", return_value=self.info))
        self.config = json.dumps(KEYS).encode()
        self.account = reply([{"perm": "read_only"}])
        self.conn = self.https.return_value

    def fake_file(self, fd, mode):
        stream = io.BytesIO(self.config)
        stream.fileno = lambda: fd
        return stream

    def run_client(self, *responses, args=None, error=None):
        self.https.reset_mock()
        self.conn.getresponse.side_effect = responses
        out, err = io.StringIO(), io.StringIO()
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
            status = okx.main(args or [])
        self.assertEqual(err.getvalue(), "")
        self.assertEqual(status, int(error is not None), out.getvalue())
        self.assertEqual(len(out.getvalue().splitlines()), 1)
        for secret in (*list(KEYS.values())[:3], "SENSITIVE-MESSAGE"):
            self.assertNotIn(secret, out.getvalue())
        result = json.loads(out.getvalue())
        if error:
            self.assertEqual(result, {"error": error})
        return result

    def test_local_check(self):
        for mode in (0o400, 0o600):
            self.info.st_mode = stat.S_IFREG | mode
            self.assertEqual(self.run_client(args=["--check"]), {"ok": True})
            self.https.assert_not_called()
        self.assertEqual([c.args[0] for c in self.open.call_args_list[:4]],
                         ["/", "fake", "conf", "okx.json"])
        for call in self.open.call_args_list:
            self.assertTrue(call.args[1] & os.O_NOFOLLOW)
        self.run_client(args=["--check", "--other"], error="USAGE")
        self.https.assert_not_called()

    def test_reject_config_file(self):
        for attr, value in (("st_mode", stat.S_IFREG | 0o640),
                            ("st_mode", stat.S_IFREG | 0o700),
                            ("st_mode", stat.S_IFIFO | 0o600),
                            ("st_nlink", 2), ("st_uid", os.geteuid() + 1)):
            with mock.patch.object(self.info, attr, value):
                self.run_client(error="CONFIG")
                self.https.assert_not_called()
        self.open.side_effect = OSError("SENSITIVE-MESSAGE")
        self.run_client(error="CONFIG")
        self.https.assert_not_called()

    def test_reject_config_contents(self):
        for raw in (b"", b"{}", self.config[:-1] + b',"demo":false}',
                    self.config + b" " * 16384,
                    *(json.dumps(dict(KEYS, **extra)).encode() for extra in
                      ({"demo": 0}, {"demo": True}, {"passphrase": ""},
                       {"api_key": "ok\r\ninjected"}, {"host": "example.org"}))):
            self.config = raw
            self.run_client(error="CONFIG")
            self.https.assert_not_called()

    def test_exact_get_requests_and_signatures(self):
        result = self.run_client(self.account, reply([]))
        self.assertEqual(result, {"time": mock.ANY, "excluded": 0, "items": []})
        self.assertIsInstance(result["time"], int)
        self.assertEqual(self.https.call_count, 2)
        for call in self.https.call_args_list:
            self.assertEqual(call.args, ("www.okx.com",))
            self.assertTrue(0 < call.kwargs["timeout"] <= 15)
            ctx = call.kwargs["context"]
            self.assertTrue(ctx.check_hostname)
            self.assertEqual(ctx.verify_mode, ssl.CERT_REQUIRED)
        paths = ["/api/v5/account/config", "/api/v5/account/positions?instType=SWAP"]
        self.assertEqual(self.conn.request.call_count, 2)
        for call, path in zip(self.conn.request.call_args_list, paths):
            self.assertEqual(call.args, ("GET", path))
            self.assertEqual(set(call.kwargs), {"headers"})
            headers = call.kwargs["headers"]
            self.assertNotIn("x-simulated-trading", headers)
            self.assertEqual(headers["OK-ACCESS-KEY"], KEYS["api_key"])
            self.assertEqual(headers["OK-ACCESS-PASSPHRASE"], KEYS["passphrase"])
            stamp = headers["OK-ACCESS-TIMESTAMP"]
            self.assertRegex(stamp, r"^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$")
            mac = hmac.new(KEYS["secret_key"].encode(), (stamp + "GET" + path).encode(),
                           hashlib.sha256)
            self.assertEqual(base64.b64decode(headers["OK-ACCESS-SIGN"]), mac.digest())

    def test_gate_before_positions(self):
        cases = [[], [{}, {}], [{"perm": "read_only"}] * 2, [{}], [None]]
        for perm in (None, "", "read_only,trade", "read_only,withdraw",
                     "read_only,read_only", "read_only ", ["read_only"]):
            cases.append([{"perm": perm}])
        for data in cases:
            self.run_client(reply(data), error="PERMISSION")
            self.assertEqual(self.conn.request.call_count, 1)

    def test_failures_are_sanitized(self):
        for status in (301, 302, 307, 308, 401, 429, 500):
            redirect = reply(status=status)
            self.run_client(redirect, error="API")
            self.assertEqual(self.https.call_count, 1)
            redirect.read.assert_not_called()
        self.run_client(reply(code="50102"), error="API")
        self.run_client(self.account, TimeoutError("SENSITIVE-MESSAGE"), error="NETWORK")
        self.run_client(ssl.SSLError("SENSITIVE-MESSAGE"), error="NETWORK")
        for raw in (b"invalid", b"[]", b'{"code":"0","data":null}',
                    b'{"code":"0","data":[{"perm":"trade","perm":"read_only"}]}',
                    b'{"code":"0","data":[],"extra":NaN}'):
            self.run_client(reply(raw=raw), error="DATA")
        with mock.patch.object(okx, "_MAX_RESPONSE", 2):
            self.run_client(self.account, error="DATA")
        incomplete = reply([])
        incomplete.length = 10
        self.run_client(self.account, incomplete, error="DATA")

    def test_net_positions_and_empty_records(self):
        rows = [ROW, dict(ROW, instId="Z-USDT-SWAP", pos="-3"),
                dict(ROW, instId="A1-USD-SWAP"),
                dict(ROW, instId="B-USDT-SWAP", pos="0", avgPx="", upl="")]
        result = self.run_client(self.account, reply(rows))
        self.assertEqual(result["excluded"], 3)
        self.assertEqual(result["items"], [
            dict(instId="ABC-USDT-SWAP", contracts=2, avg=1.1, mark=1,
                 pnl=-0.2, lever=3, mode="cross")])

    def test_both_sides(self):
        hedge = dict(ROW, instId="AB.2_X-USDT-SWAP", lever="", mgnMode="isolated")
        rows = [dict(hedge, posSide="short"), dict(hedge, posSide="long", pos="0.7")]
        result = self.run_client(self.account, reply(rows))
        self.assertEqual(result["excluded"], 1)
        self.assertEqual(result["items"], [
            dict(instId="AB.2_X-USDT-SWAP", contracts=0.7, avg=1.1,
                 mark=1, pnl=-0.2, lever=None, mode="isolated")])

    def test_bad_row_rejects_entire_result(self):
        for change in (dict(pos=True), dict(pos="1e-999"), dict(pos="NaN"),
                       dict(pos="-1", posSide="long"), dict(posSide="buy"),
                       dict(avgPx="0"), dict(markPx="-1"), dict(upl=None),
                       dict(lever="1e999"), dict(lever="0"), dict(upl="1_000"),
                       dict(mgnMode="x"), dict(instType="SPOT"), dict(instId="a-USDT-SWAP"),
                       dict(instId="AB..C-USDT-SWAP"), dict(instId="A-USDT-SWAP\n")):
            with self.subTest(change=change):
                bad = dict(ROW, instId="B-USDT-SWAP")
                bad.update(change)
                self.run_client(self.account, reply([ROW, bad]), error="DATA")
        for rows in ([ROW, ROW], [ROW, dict(ROW, mgnMode="isolated")], [None],
                     [ROW, dict(ROW, posSide="short")], [ROW, {"instType": "SWAP"}],
                     [dict(ROW, posId="1"), dict(ROW, posId="1", instId="X-USDT-SWAP")]):
            self.run_client(self.account, reply(rows), error="DATA")


if __name__ == "__main__":
    unittest.main()
