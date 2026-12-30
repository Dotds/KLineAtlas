"""Offline compatibility tests for a copy of a synthetic state file."""
from pathlib import Path
import contextlib
import io
import json
import os
import runpy
import tempfile
import unittest

tool = runpy.run_path(str(Path(__file__).with_name("queue_admin.py")))


class QueueAdminTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.folder = Path(tmp.name).resolve()
        self.file = self.folder / "state.json"
        self.rows = [dict(status=status, key="demo"+str(i), at=1764000000000,
                          title="测试", body="BODY", error=code, attempts=1)
                     for i, (status, code) in enumerate([("blocked", "AUTH"), ("uncertain", "UNKNOWN"),
                                                       ("queued", "TEMPORARY"), ("sending", None)])]
        self.file.write_text(json.dumps(dict(version=1, outbox=self.rows, mailError="AUTH",
            recent=[dict(key=row["key"], status="queued") for row in self.rows], records={"test": 99})))
        self.file.chmod(0o600)
        self.before = self.file.read_bytes()

    def call(self, action, index=None, check=lambda: None):
        args = [action]
        if index is not None:
            args.append(tool["token"](self.rows[index]))
        with contextlib.redirect_stdout(io.StringIO()) as out:
            tool["operate"](self.folder, args, check)
        return out.getvalue()

    def test_listing(self):
        text = self.call("list")
        self.assertEqual(len(text.splitlines()), 2)
        self.assertNotIn("BODY", text)
        self.assertEqual(self.file.read_bytes(), self.before)

    def test_confirmed_in_inbox(self):
        self.call("received", 1)
        state = json.loads(self.file.read_text())
        self.assertEqual(state["recent"][1]["status"], "sent")
        self.assertEqual(len(state["outbox"]), 3)
        self.assertEqual(state["records"], {"test":99})
        self.assertEqual(self.file.stat().st_mode & 0o777, 0o600)
        with self.assertRaises(SystemExit):
            self.call("received", 1)

    def test_retry(self):
        for index, action in ((0,"retry"),(1,"retry-missing")):
            self.call(action, index)
            state = json.loads(self.file.read_text())
            item = state["outbox"][index]
            self.assertEqual(item["status"], "queued")
            self.assertEqual(item["attempts"], 1)
            self.assertNotIn("error", item)
            with self.assertRaises(SystemExit):
                self.call(action, index)

    def test_prevent_unsafe_changes(self):
        for cmd, i in (("retry",1),("received",0),("retry",2),("retry-missing",3)):
            with self.assertRaises(SystemExit):
                self.call(cmd, i)
        def active():
            raise SystemExit()
        with self.assertRaises(SystemExit):
            self.call("retry", 0, active)
        self.rows[0]["attempts"] += 1
        with self.assertRaises(SystemExit):
            self.call("retry", 0)
        self.assertEqual(self.before, self.file.read_bytes())

if __name__ == "__main__":
    unittest.main()
