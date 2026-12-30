"""Live OKX USDT perpetual longs. Run with python3 -I okx.py [--check]."""

import base64
from datetime import datetime, timezone
from decimal import Decimal
import hmac
import http.client
import json
import math
import os
from pathlib import Path
import re
import ssl
import stat
import sys
import time


_CONFIG = "/api/v5/account/config"
_POSITIONS = "/api/v5/account/positions?instType=SWAP"
_MAX_RESPONSE = 8 * 1024 * 1024
_SYMBOL = re.compile(r"[A-Z0-9]+(?:[._][A-Z0-9]+)*-([A-Z0-9]+)-SWAP")
_DECIMAL = re.compile(r"-?[0-9]+(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?")


class _Failure(Exception):
    """Only constant error identifiers may cross the process boundary."""


def _number(value, *, positive=False):
    if not isinstance(value, str) or len(value) > 128 or not _DECIMAL.fullmatch(value):
        raise ValueError
    number = float(value)
    if not math.isfinite(number) or (number == 0 and not Decimal(value).is_zero()):
        raise ValueError
    if positive and number <= 0:
        raise ValueError
    return number


def _unique(pairs):
    obj = {}
    for key, value in pairs:
        if key in obj:
            raise ValueError
        obj[key] = value
    return obj


def _decode(raw):
    return json.loads(raw.decode("utf-8"), object_pairs_hook=_unique,
                      parse_constant=_number, parse_float=_number)


def _read_config():
    root = Path(os.environ.get("ATLAS_CONFIG_DIR", "~/.config/klineatlas")).expanduser()
    if not root.is_absolute() or ".." in root.parts:
        raise ValueError
    # Walk using directory descriptors so that no path component can be a link.
    flags = os.O_RDONLY | os.O_NOFOLLOW
    directory = os.open("/", flags | os.O_DIRECTORY)
    try:
        for part in root.parts[1:]:
            child = os.open(part, flags | os.O_DIRECTORY, dir_fd=directory)
            os.close(directory)
            directory = child
        fd = os.open("okx.json", flags | os.O_NONBLOCK, dir_fd=directory)
    finally:
        os.close(directory)
    with os.fdopen(fd, "rb") as file:
        info = os.fstat(file.fileno())
        if (not stat.S_ISREG(info.st_mode) or info.st_uid != os.geteuid()
                or info.st_nlink != 1 or stat.S_IMODE(info.st_mode) not in (0o400, 0o600)):
            raise ValueError
        raw = file.read(16385)
    if len(raw) > 16384:
        raise ValueError
    config = _decode(raw)
    fields = {"api_key", "secret_key", "passphrase"}
    if (not isinstance(config, dict) or set(config) != fields | {"demo"}
            or config["demo"] is not False):
        raise ValueError
    for field in fields:
        value = config[field]
        if not isinstance(value, str) or not re.fullmatch(r"[!-~]+", value):
            raise ValueError
    return config


def _get(config, path):
    if path not in (_CONFIG, _POSITIONS):
        raise _Failure("INTERNAL")
    stamp = datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")
    message = (stamp + "GET" + path).encode("ascii")
    mac = hmac.digest(config["secret_key"].encode("ascii"), message, "sha256")
    headers = {
        "OK-ACCESS-KEY": config["api_key"],
        "OK-ACCESS-PASSPHRASE": config["passphrase"],
        "OK-ACCESS-SIGN": base64.b64encode(mac).decode("ascii"),
        "OK-ACCESS-TIMESTAMP": stamp,
        "Content-Type": "application/json",
        "Accept": "application/json",
    }
    # HTTPSConnection connects directly and never follows redirects.
    context = ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
    context.minimum_version = ssl.TLSVersion.TLSv1_2
    context.load_default_certs()
    connection = http.client.HTTPSConnection("www.okx.com", timeout=10, context=context)
    try:
        connection.request("GET", path, headers=headers)
        with connection.getresponse() as response:
            if response.status != 200:
                raise _Failure("API")
            raw = response.read(_MAX_RESPONSE + 1)
            if len(raw) > _MAX_RESPONSE or response.length not in (None, 0):
                raise _Failure("DATA")
    finally:
        connection.close()
    payload = _decode(raw)
    if not isinstance(payload, dict) or not isinstance(payload.get("code"), str):
        raise _Failure("DATA")
    if payload["code"] != "0":
        raise _Failure("API")
    if not isinstance(payload.get("data"), list):
        raise _Failure("DATA")
    return payload["data"]


def _longs(rows):
    items = []
    seen, position_ids, included = set(), set(), set()
    for row in rows:
        if not isinstance(row, dict) or row.get("instType") != "SWAP":
            raise ValueError
        symbol, mode, side = row["instId"], row["mgnMode"], row["posSide"]
        match = _SYMBOL.fullmatch(symbol)
        if not match or mode not in ("cross", "isolated") or side not in ("net", "long", "short"):
            raise ValueError
        if "posId" in row:
            pid = row["posId"]
            if not re.fullmatch(r"[0-9]+", pid) or pid in position_ids:
                raise ValueError
            position_ids.add(pid)
        key = (symbol, mode, side)
        if key in seen or (symbol, mode, "net") in seen:
            raise ValueError
        if side == "net" and any((symbol, mode, s) in seen for s in ("long", "short")):
            raise ValueError
        seen.add(key)
        size = _number(row["pos"])
        if size < 0 and side != "net":
            raise ValueError
        # OKX may report a funded isolated position with no contracts or entry.
        if size == 0:
            for name in ("avgPx", "markPx", "upl", "lever"):
                if row.get(name) not in ("", None):
                    _number(row[name])
            continue
        avg = _number(row["avgPx"], positive=True)
        mark = _number(row["markPx"], positive=True)
        pnl = _number(row["upl"])
        lever = row.get("lever")
        lever = None if lever in (None, "") else _number(lever, positive=True)
        if match.group(1) != "USDT" or size < 0 or side == "short":
            continue
        if symbol in included:
            raise ValueError
        included.add(symbol)
        items.append(dict(instId=symbol, contracts=size, avg=avg, mark=mark,
                          pnl=pnl, lever=lever, mode=mode))
    return items


def _run(args):
    if args not in ([], ["--check"]):
        raise _Failure("USAGE")
    try:
        config = _read_config()
    except Exception:
        raise _Failure("CONFIG") from None
    if args:
        return {"ok": True}
    account = _get(config, _CONFIG)
    if (len(account) != 1 or not isinstance(account[0], dict)
            or account[0].get("perm") != "read_only"):
        raise _Failure("PERMISSION")
    rows = _get(config, _POSITIONS)
    received = time.time_ns() // 1_000_000
    items = _longs(rows)
    return {"time": received, "items": items, "excluded": len(rows) - len(items)}


def main(args):
    try:
        output = json.dumps(_run(args), allow_nan=False, separators=(",", ":"))
    except _Failure as failure:
        error = failure.args[0]
    except (OSError, http.client.HTTPException):
        error = "NETWORK"
    except (KeyError, TypeError, ValueError, ArithmeticError, RecursionError):
        error = "DATA"
    except (Exception, KeyboardInterrupt):
        error = "INTERNAL"
    else:
        print(output)
        return 0
    print(json.dumps({"error": error}, separators=(",", ":")))
    return 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
