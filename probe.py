"""Read-only smoke checks for two public price services. No keys or prices logged."""
import argparse
import datetime as dt
import json
import math
import time
import urllib.error
import urllib.request

URLS = {
    "btc": "https://data-api.binance.vision/api/v3/klines?symbol=BTCUSDT&interval=1m&limit=6",
    "gold": "https://api.gold-api.com/price/XAU",
}


def inspect(key, data, now):
    if key == "gold":
        if data["symbol"] != "XAU" or not 0 < float(data["price"]) < math.inf:
            raise ValueError("bad quote")
        t = dt.datetime.fromisoformat(data["updatedAt"].replace("Z", "+00:00"))
        if t.tzinfo is None:
            raise ValueError("timezone missing")
        return {"snapshot_age_s": round(now - t.timestamp(), 2)}
    if len(data) != 6:
        raise ValueError("insufficient bars")
    for n, bar in enumerate(data):
        o, h, low, c, v = map(float, bar[1:6])
        if not (0 < low <= min(o, c) <= max(o, c) <= h < math.inf and 0 <= v < math.inf):
            raise ValueError("inconsistent prices")
        if bar[0] % 60000 or bar[6] != bar[0] + 59999 or (n and bar[0] - data[n-1][0] != 60000):
            raise ValueError("time gap")
    # An open bar is a valid response, but is never used as a closed observation.
    closed = [b[6] for b in data if b[6] < now * 1000]
    if not closed:
        raise ValueError("no closed bars")
    return {"last_closed_age_s": round(now - max(closed) / 1000, 2)}


def sample(key):
    start = time.monotonic()
    result = {"source": key, "ok": False}
    try:
        request = urllib.request.Request(URLS[key], headers={"Accept": "application/json"})
        with urllib.request.urlopen(request, timeout=8) as response:
            raw = response.read(65536)
            result["http"] = response.status
        result.update(inspect(key, json.loads(raw), time.time()))
        result["ok"] = True
    except urllib.error.HTTPError as exc:
        result["http"] = exc.code
    except (OSError, KeyError, ValueError, IndexError, TypeError, AttributeError) as exc:
        result["error"] = type(exc).__name__
    result["elapsed_ms"] = round(1000 * (time.monotonic() - start), 1)
    result["at"] = dt.datetime.now(dt.timezone.utc).isoformat()
    return result


def self_test():
    bars = [[i*60000, 2, 3, 1, 2, 8, (i+1)*60000-1] for i in range(6)]
    assert inspect("btc", bars, 330)["last_closed_age_s"] == 30.0
    assert inspect("gold", {"symbol": "XAU", "price": 1, "updatedAt": "2026-01-01T00:00:00Z"},
                   1767225610)["snapshot_age_s"] == 10
    for column, bad in [(0, 0), (2, 1), (5, -1)]:
        broken = [b[:] for b in bars]
        broken[3][column] = bad
        try:
            inspect("btc", broken, 330)
        except ValueError:
            continue
        raise AssertionError(column)
    print("PASS · OHLC, volume, gaps, UTC and open-bar exclusion")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("check", choices=["test", *URLS])
    parser.add_argument("--samples", type=int, default=1, choices=range(1, 61), metavar="1..60")
    args = parser.parse_args()
    if args.check == "test":
        self_test()
    else:
        for i in range(args.samples):
            if i:
                time.sleep(35)
            row = sample(args.check)
            print(json.dumps(row), flush=True)
            if not row["ok"]:
                raise SystemExit(1)
