"""Preflight the selected local OKX profile without displaying any credentials."""
import os
import stat
import sys
import tomllib
from pathlib import Path


def valid():
    file = Path.home() / ".okx" / "config.toml"
    if file.parent.is_symlink():
        return False
    with os.fdopen(os.open(file, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK), "rb") as f:
        info = os.fstat(f.fileno())
        if not (stat.S_ISREG(info.st_mode) and info.st_uid == os.getuid()
                and stat.S_IMODE(info.st_mode) == 0o600 and info.st_nlink == 1):
            return False
        p = tomllib.load(f)["profiles"]["readonly"]
    return (p.get('demo') is False and set(p) == {'api_key','secret_key','passphrase','demo'}
            and all(isinstance(p[k],str) and p[k].strip() for k in ('api_key','secret_key','passphrase')))


try:
    ok = valid()
except Exception:
    ok = False
sys.exit(0 if ok else 1)
