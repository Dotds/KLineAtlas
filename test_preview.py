"""Ensure the personal workspace download matches the current shared sources."""

import subprocess
import sys
import unittest
from pathlib import Path


class PreviewDelivery(unittest.TestCase):
    def test_archive_matches_fresh_build(self):
        packer = Path(__file__).resolve().parent / "preview" / "pack.py"
        subprocess.run([sys.executable, str(packer), "--check"], check=True)
