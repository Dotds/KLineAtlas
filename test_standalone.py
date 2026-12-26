"""Regression coverage for the standalone download, independent of the trial."""
import io
import tempfile
import unittest
from pathlib import Path
from zipfile import ZipFile

import build


class StandaloneDelivery(unittest.TestCase):
    def test_downloads_embed_current_market_validators(self):
        page = (build.ROOT / "KLineAtlas.html").read_bytes()
        with ZipFile(build.ROOT / "KLineAtlas-web.zip") as archive:
            for name in ("feeds.js", "perps.js"):
                source = (build.ROOT / name).read_bytes().replace(b"\r\n", b"\n")
                with self.subTest(asset=name, download="zip"):
                    self.assertTrue(archive.read(name) == source, name)
                with self.subTest(asset=name, download="html"):
                    self.assertEqual(page.count(b"<script>" + source + b"</script>"), 1, name)

    def test_check_reports_all_stale_outputs_without_writing(self):
        current = build.outputs()
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            for name, data in current.items():
                (root / name).write_bytes(data)
            build.check_outputs(current, root)
            target = root / "KLineAtlas-web.zip"
            with ZipFile(io.BytesIO(target.read_bytes())) as src, ZipFile(target, "w") as dst:
                for name in src.namelist():
                    dst.writestr(name, b"old" if name == "feeds.js" else src.read(name))
            old = target.read_bytes()
            (root / "KLineAtlas.html").write_bytes(b"old")
            (root / "SHA256SUMS").unlink()
            with self.assertRaises(SystemExit) as caught:
                build.check_outputs(current, root)
            message = str(caught.exception)
            for label in ("feeds.js", "KLineAtlas.html", "SHA256SUMS (missing)"):
                self.assertIn(label, message)
            self.assertNotIn("perps.js", message)
            self.assertEqual(target.read_bytes(), old)
            self.assertFalse((root / "SHA256SUMS").exists())

    def test_invalid_or_extra_entries_fail_closed(self):
        data = build.outputs()["KLineAtlas-web.zip"]
        self.assertIn("unreadable", build.archive_diff(data, b"broken"))
        buf = io.BytesIO(data)
        with ZipFile(buf, "a") as archive:
            archive.writestr("unexpected.txt", b"")
        self.assertIn("file list", build.archive_diff(data, buf.getvalue()))
