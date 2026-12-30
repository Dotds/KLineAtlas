"""Only return a configuration status. Never print values or parse exceptions."""
import os
import stat
import sys
import tomllib
from pathlib import Path

def ready():
    path = Path.home() / ".okx" / "config.toml"
    if path.parent.is_symlink():
        return False
    with os.fdopen(os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK), "rb") as f:
        meta = os.fstat(f.fileno())
        if not (stat.S_ISREG(meta.st_mode) and meta.st_uid == os.getuid()
                and stat.S_IMODE(meta.st_mode) == 0o600 and meta.st_nlink == 1):
            return False
        data = tomllib.load(f)
    profile = data["profiles"]["readonly"]
    return (data["default_profile"] == "readonly" and profile["demo"] is False
            and all(isinstance(profile[k], str) and profile[k].strip()
                    for k in ("api_key", "secret_key", "passphrase")))

try:
    ok = ready()
except Exception:
    ok = False
print("\n本机配置已保存。实盘 readonly，文件权限 600。尚未验证 API 权限。" if ok else
      "\n未确认配置完整。请勿把密钥、截图或配置文件发到聊天里。")
sys.exit(0 if ok else 1)
