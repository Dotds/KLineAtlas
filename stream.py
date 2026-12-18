"""Sample the public BTCUSDT one-minute kline stream. Requires websockets 15+."""
import asyncio
import json
import math
import statistics
import time
from websockets.asyncio.client import connect


async def sample():
    url = "wss://data-stream.binance.vision:443/ws/btcusdt@kline_1m"
    lags, intervals = [], []
    previous = None
    async with connect(url, open_timeout=10, close_timeout=4) as socket:
        for _ in range(31):
            msg = json.loads(await asyncio.wait_for(socket.recv(), 12))
            received, tick = time.time_ns() // 1000000, time.monotonic()
            if msg["s"] != "BTCUSDT" or msg["k"]["i"] != "1m" or msg["e"] != "kline":
                raise ValueError("unexpected event")
            lags.append(received - int(msg["E"]))
            if previous is not None:
                intervals.append((tick - previous) * 1000)
            previous = tick
            print(json.dumps({"received_ms": received, "source_ms": msg["E"],
                              "lag_ms": lags[-1], "closed": msg["k"]["x"]}), flush=True)
    print(json.dumps({"n": len(lags), "median_lag_ms": statistics.median(lags),
                      "p95_lag_ms": sorted(lags)[math.ceil(.95 * len(lags))-1],
                      "median_interval_ms": round(statistics.median(intervals))}))


if __name__ == "__main__":
    asyncio.run(sample())
