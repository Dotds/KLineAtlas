"""Offline single-message recovery for KLineAtlas. Never sends mail or stops a service."""
import datetime
import fcntl
import hashlib
import json
import os
from pathlib import Path
import pwd
import stat
import subprocess
import sys
import tempfile
import time

PENDING = ("blocked", "uncertain")


def token(item):
    # Bind confirmation to one delivery attempt, even if another later fails for the same event.
    fields = [item[k] for k in ("key", "at", "attempts", "status", "error")]
    return hashlib.sha256(json.dumps(fields).encode()).hexdigest()[:24]


def preview(state):
    for item in state["outbox"]:
        if item["status"] not in PENDING:
            continue
        zone = datetime.timezone(datetime.timedelta(hours=8))
        at = datetime.datetime.fromtimestamp(item["at"] / 1000, zone)
        title = "".join(c for c in item["title"] if c.isprintable())[:96]
        print(token(item), at.strftime("%Y-%m-%d %H:%M:%S"), item["status"], item["error"], title)


def adjust(state, action, ticket):
    pending = state["outbox"]
    matches = [m for m in pending if m["status"] in PENDING and token(m) == ticket]
    if len(matches) != 1:
        raise SystemExit("编号不匹配或状态已变，未修改。")
    item = matches[0]
    if action == "received":
        if item["status"] != "uncertain":
            raise SystemExit("只有结果未知的邮件可标记为已收到。")
        pending.remove(item)
        for entry in state["recent"]:
            if entry["key"] == item["key"]:
                entry["status"] = "sent"
    elif (action == "retry" and item["status"] == "blocked") or (
            action == "retry-missing" and item["status"] == "uncertain"):
        item.update(status="queued", due=time.time_ns() // 1_000_000)
        item.pop("error", None)
    else:
        raise SystemExit("操作与邮件状态不符，未修改。")
    state["mailError"] = next((m["error"] for m in pending if m.get("error")), None)


def offline():
    result = subprocess.run(["/usr/bin/systemctl", "show", "klineatlas.service",
                             "-p", "LoadState", "-p", "ActiveState", "-p", "MainPID"],
                            capture_output=True, check=True, text=True, timeout=5,
                            env={"PATH": "/usr/bin:/bin", "LC_ALL": "C"})
    if set(result.stdout.splitlines()) != {"ActiveState=inactive", "LoadState=loaded", "MainPID=0"}:
        raise SystemExit("更改前需要先停止 klineatlas 服务，未修改。")


def operate(directory, args, check_offline=offline):
    if args != ["list"] and not (len(args) == 2 and args[0] in ("received", "retry", "retry-missing")):
        raise SystemExit("queue_admin.py list | received 编号 | retry 编号 | retry-missing 编号")
    st = directory.lstat()
    if (not stat.S_ISDIR(st.st_mode) or directory.resolve() != directory or
            st.st_uid != os.getuid() or st.st_mode & 0o077):
        raise ValueError()
    fd = os.open(directory, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    try:
        fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        state_file = directory / "state.json"
        with os.fdopen(os.open(state_file, os.O_RDONLY | os.O_NONBLOCK | os.O_NOFOLLOW), "rb") as f:
            s = os.fstat(f.fileno())
            if (not stat.S_ISREG(s.st_mode) or s.st_uid != os.getuid()
                    or s.st_nlink != 1 or stat.S_IMODE(s.st_mode) != 0o600):
                raise ValueError()
            state = json.load(f)
        if state["version"] != 1:
            raise ValueError()
        if args == ["list"]:
            return preview(state)
        check_offline()
        adjust(state, *args)
        with tempfile.NamedTemporaryFile(dir=directory, mode="w", delete=False) as f:
            temp = Path(f.name)
            try:
                json.dump(state, f, allow_nan=False, separators=(",", ":"))
                f.flush()
                os.fsync(f.fileno())
                check_offline()
                if not os.path.samestat(s, state_file.lstat()):
                    raise SystemExit("队列已变化，请重新核对。")
                os.replace(temp, state_file)
                os.fsync(fd)
            finally:
                temp.unlink(missing_ok=True)
        print("已更新一条记录。请启动服务并核对状态。")
    finally:
        os.close(fd)


if __name__ == "__main__":
    try:
        os.umask(0o077)
        account = pwd.getpwnam("klineatlas")
        if os.getuid() != account.pw_uid or account.pw_dir != "/var/lib/klineatlas":
            sys.exit("仅允许由 klineatlas 服务账号执行。")
        operate(Path(account.pw_dir) / ".local/state/klineatlas", sys.argv[1:])
    except Exception:
        sys.exit("操作未确认，请核对服务、文件权限和队列状态。")
