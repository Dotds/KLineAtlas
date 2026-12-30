"""Offline tests. Only throwaway configuration and a scripted SMTP peer are used."""

from email import policy
from email.parser import BytesParser
import io
import json
import os
from pathlib import Path
import runpy
import socket
import ssl
import subprocess
import sys
import tempfile
import unittest
from unittest import mock


SCRIPT = Path(__file__).with_name("mail.py").resolve()
CONFIG = {
    "host": "smtp.example.org", "port": 465, "mode": "ssl",
    "user": "alice", "password": "test-only",
    "sender": "alerts+1@example.org", "recipient": "first.last@example.net",
}
EVENT = {"key": "已收盘-001", "at": 1704153600000, "title": "烛图提醒 · 突破",
         "body": "第一行\n第二行\nBcc: other@example.org"}
AUTH = ["220 hi", "250-hi", "250 AUTH PLAIN", "235 logged in"]
ACCEPT = ["250 sender ok", "250 recipient ok", "354 continue", "250 accepted", "221 bye"]


class MailTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.path = Path(directory.name).resolve() / "mail.json"
        self.configure()
        self.connections = []
        self.handshakes = []
        self.sent = []
        self.replies = []
        self.socket_error = None
        self.tls_error = None

    def configure(self, **changes):
        self.path.write_text(json.dumps({**CONFIG, **changes}), encoding="utf-8")
        self.path.chmod(0o600)

    def invoke(self, data=b"", args=(), code=None):
        if isinstance(data, dict):
            data = json.dumps(data, ensure_ascii=False).encode()
        stdin = io.TextIOWrapper(io.BytesIO(data), encoding="utf-8")
        stdout, stderr = io.StringIO(), io.StringIO()
        settings = {"ATLAS_CONFIG_DIR": str(self.path.parent), "HOME": str(self.path.parent)}

        def wrap(context, raw, *, server_hostname):
            self.handshakes.append((context, server_hostname, len(self.sent)))
            if self.tls_error:
                raise self.tls_error
            return raw

        with mock.patch.dict(os.environ, settings, clear=True), \
                mock.patch.object(sys, "argv", [str(SCRIPT), *args]), \
                mock.patch.multiple(sys, stdin=stdin, stdout=stdout, stderr=stderr), \
                mock.patch.object(socket, "getfqdn", return_value="client.example.org"), \
                mock.patch.object(socket, "create_connection", side_effect=self.connect), \
                mock.patch.object(ssl.SSLContext, "wrap_socket", wrap), \
                self.assertRaises(SystemExit) as exit_info:
            runpy.run_path(str(SCRIPT), run_name="__main__")
        expected = {"ok": True} if code is None else {
            "ok": False, "code": code, "retry": code == "TEMPORARY"}
        self.assertEqual(stderr.getvalue(), "")
        self.assertEqual(stdout.getvalue().strip(), json.dumps(expected, separators=(",", ":")))
        self.assertEqual(exit_info.exception.code, int(code is not None))

    def connect(self, address, timeout, *args, **kwargs):
        # Exercise smtplib, substituting only the socket and TLS handshake.
        self.connections.append((address, timeout))
        if self.socket_error:
            raise self.socket_error
        responses = io.BytesIO(b"".join(line.encode() + b"\r\n" for line in self.replies))
        return mock.Mock(makefile=mock.Mock(return_value=responses), sendall=self.sent.append)

    def check(self, expected, **extra):
        result = subprocess.run(
            [sys.executable, "-I", "-B", SCRIPT, "--check"],
            env={"ATLAS_CONFIG_DIR": str(self.path.parent), "HOME": str(self.path.parent), **extra},
            input=b"", capture_output=True, timeout=5,
        )
        self.assertEqual(result.returncode, 0 if expected else 1, result.stderr)
        self.assertEqual(result.stderr, b"")
        self.assertEqual(json.loads(result.stdout), {"ok": True} if expected else
                         {"ok": False, "code": "CONFIG", "retry": False})

    def test_check_validates_permissions_without_input(self):
        for mode in (0o600, 0o400, 0o644, 0o640, 0o700):
            with self.subTest(mode=mode):
                self.path.chmod(mode)
                self.check(mode in (0o600, 0o400))

    def test_default_config_directory_under_temporary_home(self):
        fallback = self.path.parent / ".config" / "klineatlas"
        fallback.mkdir(parents=True)
        self.path.rename(fallback / "mail.json")
        self.check(True, ATLAS_CONFIG_DIR="")

    def test_no_missing_symlink_hardlink_or_fifo(self):
        target = self.path.rename(self.path.with_name("target"))
        self.check(False)
        self.path.symlink_to(target)
        self.check(False)
        self.path.unlink()
        os.link(target, self.path)
        self.check(False)
        self.path.unlink()
        os.mkfifo(self.path, mode=0o600)
        self.check(False)

    def test_parent_link_and_recipient_pin(self):
        here = self.path.parent
        link = here / "alias"
        link.symlink_to(here, target_is_directory=True)
        self.check(False, ATLAS_CONFIG_DIR=str(link))
        pin = here / "recipient"
        pin.write_text(CONFIG["recipient"] + "\n", encoding="ascii")
        pin.chmod(0o600)
        self.check(True, ATLAS_PIN=str(pin))
        self.check(False, ATLAS_PIN=str(link / "recipient"))
        shortcut = here / "shortcut"
        shortcut.symlink_to(pin)
        self.check(False, ATLAS_PIN=str(shortcut))
        pin.chmod(0o644)
        self.check(False, ATLAS_PIN=str(pin))

    def test_owner_mismatch(self):
        with mock.patch("os.geteuid", return_value=self.path.stat().st_uid + 1):
            self.invoke(args=["--check"], code="CONFIG")

    def test_check_rejects_bad_config(self):
        for field, value in [
            ("host", "https://smtp.example.org"), ("host", "smtp.example.org:465"),
            ("mode", "plain"), ("port", True), ("port", 0), ("port", 65536),
            ("user", " "), ("password", ""), ("password", "a\nb"),
            ("sender", "a@example.org\nBcc: b@example.org"),
            ("recipient", "a@example.org,b@example.org"),
            ("recipient", "a@example.org; b@example.org"),
            ("recipient", "a@example.org\r\nCc: b@example.org"),
            ("recipient", ["a@example.org"]), ("recipient", "someone <a@example.org>"),
            ("recipient", "a..b@example.org"), ("recipient", "a@-example.org"),
            ("recipient", "=?utf-8?q?hi=0ABcc=3Ax?=@example.org"),
        ]:
            with self.subTest(field=field, value=value):
                self.configure(**{field: value})
                self.invoke(args=["--check"], code="CONFIG")

    def test_check_rejects_missing_or_duplicate_fields_and_bad_json(self):
        for data in (b"{}", b"\xff", b"not-json", b'"str"', b'{"port":587,' +
                     json.dumps(CONFIG).encode()[1:]):
            self.path.write_bytes(data)
            self.invoke(args=["--check"], code="CONFIG")

    def test_check_never_connects(self):
        self.invoke(args=["--check"])
        self.invoke(args=["--wrong"], code="INPUT")
        self.assertFalse(self.connections)

    def test_invalid_input_cannot_override_mailbox_or_inject_headers(self):
        for event in [
            b"", b"\xff", b"{", b"null", b"x" * 300000,
            {**EVENT, "recipient": "other@example.org"}, {**EVENT, "key": ""},
            {**EVENT, "title": "提醒\nBcc: b@example.org"}, {**EVENT, "title": "提醒\rHi"},
            {**EVENT, "title": "=?utf-8?q?abc=0D=0ABcc=3Aeve=40example.org?="},
            {**EVENT, "body": []}, {**EVENT, "at": False}, {**EVENT, "at": 10**30},
        ]:
            self.invoke(event, code="INPUT")
        self.assertFalse(self.connections)

    def assert_transport(self, port, pre_tls):
        self.assertEqual(len(self.connections), 1)
        address, timeout = self.connections[0]
        self.assertEqual(address, (CONFIG["host"], port))
        self.assertTrue(0 < timeout <= 15)
        self.assertEqual(len(self.handshakes), 1)
        context, name, before = self.handshakes[0]
        self.assertTrue(context.check_hostname)
        self.assertEqual(context.verify_mode, ssl.CERT_REQUIRED)
        self.assertGreaterEqual(context.minimum_version, ssl.TLSVersion.TLSv1_2)
        self.assertEqual(name, CONFIG["host"])
        self.assertEqual(before, pre_tls)
        self.assertTrue(self.sent[pre_tls].lower().startswith(b"ehlo "))
        self.assertTrue(self.sent[pre_tls + 1].startswith(b"AUTH PLAIN "))
        self.assertEqual(self.sent[pre_tls + 2:pre_tls + 5], [
            b"mail FROM:<alerts+1@example.org>\r\n",
            b"rcpt TO:<first.last@example.net>\r\n", b"data\r\n",
        ])
        wire = self.sent[pre_tls + 5]
        self.assertTrue(wire.endswith(b"\r\n.\r\n"))
        body = wire.split(b"\r\n\r\n", 1)[1]
        self.assertTrue(all(len(line) <= 76 for line in body.splitlines()))
        return BytesParser(policy=policy.default).parsebytes(wire[:-3])

    def test_ssl_envelope_and_chinese_content(self):
        self.replies = AUTH + ACCEPT
        self.invoke(EVENT)
        message = self.assert_transport(465, 0)
        self.assertEqual(message["To"], CONFIG["recipient"])
        self.assertEqual(message["From"], CONFIG["sender"])
        self.assertIsNone(message["Bcc"])
        self.assertEqual(message["Subject"], EVENT["title"])
        self.assertEqual(message["Date"].datetime.isoformat(), "2024-01-02T08:00:00+08:00")
        self.assertIn(EVENT["body"], message.get_content().replace("\r\n", "\n"))
        self.assertIn("北京时间", message.get_content())
        self.assertIn("2024-01-02 08:00:00", message.get_content())

    def test_starttls_upgrades_before_auth_and_sends_second_ehlo(self):
        self.configure(mode="starttls", port=587)
        self.replies = ["220 hi", "250-hi", "250 STARTTLS", "220 ready"] + AUTH[1:] + ACCEPT
        self.invoke(EVENT)
        self.assert_transport(587, 2)
        self.assertEqual(self.sent[1], b"STARTTLS\r\n")

    def test_same_key_stable_message_id_even_if_text_changes(self):
        identifiers = []
        self.replies = AUTH + ACCEPT
        for changes in [{}, {"title": "再试"}, {"key": "另一事件"}]:
            self.connections.clear()
            self.handshakes.clear()
            self.sent.clear()
            self.invoke({**EVENT, **changes})
            identifiers.append(str(self.assert_transport(465, 0)["Message-ID"]))
        self.assertRegex(identifiers[0], r"^<[a-f0-9]{64}@klineatlas\.invalid>$")
        self.assertEqual(identifiers[0], identifiers[1])
        self.assertNotEqual(identifiers[0], identifiers[2])

    def test_starttls_required_even_if_plain_auth_advertised(self):
        self.configure(mode="starttls", port=587)
        self.replies = AUTH + ACCEPT
        self.invoke(EVENT, code="TLS")
        self.assertEqual(len(self.sent), 1)
        self.assertTrue(self.sent[0].lower().startswith(b"ehlo "))

    def test_invalid_certificate_blocks_auth_no_fallback(self):
        self.tls_error = ssl.SSLCertVerificationError("private server name")
        self.invoke(EVENT, code="TLS")
        self.assertFalse(self.sent)
        self.assertEqual(len(self.connections), 1)

    def test_auth_required_before_mail(self):
        for replies, code in [
            (["220 hi", "250 hello"], "AUTH"),
            (AUTH[:-1] + ["535 test-only first.last@example.net"], "AUTH"),
            (AUTH[:-1] + ["503 already logged in"], "AUTH"),
            (AUTH[:-1] + ["454 try later"], "TEMPORARY"),
        ]:
            with self.subTest(replies=replies):
                self.sent.clear()
                self.replies = replies + ACCEPT
                self.invoke(EVENT, code=code)
                self.assertFalse(any(line.lower().startswith(b"mail ") for line in self.sent))

    def test_smtp_rejections_and_safe_retries(self):
        for responses, code in [
            (["550 sender rejected"], "REJECTED"),
            (["250 ok", "450 busy"], "TEMPORARY"),
            (["250 ok", "550 first.last@example.net refused"], "REJECTED"),
            (ACCEPT[:3] + ["451 temporary"], "TEMPORARY"),
            (ACCEPT[:3] + ["552 too big"], "REJECTED"),
            ([], "TEMPORARY"),  # Connection dropped before any message data.
            (ACCEPT[:3], "UNKNOWN"),  # No final acknowledgement.
            (ACCEPT[:-1] + ["421 quit failed"], None),
        ]:
            with self.subTest(responses=responses):
                self.replies = AUTH + responses
                self.invoke(EVENT, code=code)

    def test_socket_timeout_retriable_and_unexpected_errors_redacted(self):
        self.socket_error = TimeoutError("private server name")
        self.invoke(EVENT, code="TEMPORARY")
        self.socket_error = RuntimeError("test-only first.last@example.net")
        self.invoke(EVENT, code="UNKNOWN")


if __name__ == "__main__":
    unittest.main()
