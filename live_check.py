"""Optional BTC/USDT spot pipeline check. Never saves prices, symbols from a user or account data."""
import asyncio
import json
import math
from pathlib import Path
import statistics
import subprocess
import time
from urllib.request import urlopen

from websockets.asyncio.client import connect

NODE = r"""
require('./feeds.js');require('./engine.js');require('./studies.js');require('./chart.js');
const {history,now,events}=JSON.parse(require('node:fs').readFileSync(0,'utf8'));
let rows=AtlasFeed.history(history,'1m',now),latest=0,confirmations=0;
for(const msg of events){
  if (msg.E<=latest) throw Error('event clock');
  latest=msg.E;
  rows=AtlasFeed.update(rows,msg,'BTCUSDT','1m');
  if(msg.k.x)confirmations++;
  const result=AtlasEngine.analyse(rows);
  if(result.events.some(e=>!rows[e.i].closed))throw Error('unconfirmed signal');
  const {svg}=AtlasChart.draw({rows,result,width:750,height:420,limit:80});
  if(/NaN|Infinity|undefined/.test(svg))throw Error('invalid chart');
}
console.log(JSON.stringify({bars:rows.length,closedMessages:confirmations,charts:events.length}));
"""


async def run():
    url = "https://data-api.binance.vision/api/v3/klines?symbol=BTCUSDT&interval=1m&limit=500"
    with urlopen(url, timeout=20) as response:
        data = json.load(response)
    now = time.time_ns() // 1000000
    events, lags = [], []
    async with connect("wss://data-stream.binance.vision:443/ws/btcusdt@kline_1m",
                       open_timeout=15, close_timeout=4) as ws:
        for _ in range(35):
            event = json.loads(await asyncio.wait_for(ws.recv(), timeout=15))
            lag = time.time_ns() // 1000000 - event["E"]
            if not -5000 <= lag <= 15000:
                raise ValueError("stale event or clock")
            events.append(event)
            lags.append(lag)
    result = subprocess.run(["node", "-e", NODE], input=json.dumps(dict(history=data, now=now, events=events)),
                            text=True, cwd=Path(__file__).resolve().parent, capture_output=True)
    if result.returncode:
        raise ValueError("pipeline rejected the data, check continuity and clock")
    print(json.dumps(dict(start_ms=now, **json.loads(result.stdout), median_ms=statistics.median(lags),
                          p95_ms=sorted(lags)[math.ceil(.95*len(lags))-1], lag_ms=lags)))


if __name__ == "__main__":
    asyncio.run(run())
