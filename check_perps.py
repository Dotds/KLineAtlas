"""Opt-in Binance USDⓈ-M public market data smoke test. No credentials or prices logged."""
import asyncio
import json
import subprocess
import time
from pathlib import Path
from urllib.request import Request, urlopen
from websockets.asyncio.client import connect

ROOT = Path(__file__).resolve().parent
BASE = "https://fapi.binance.com/fapi/v1/"


def js(body, value=None):
    res = subprocess.run(["node", "-e", """
    require('./feeds.js'); require('./instruments.js'); require('./perps.js');
    const F = AtlasPerps, x = JSON.parse(require('node:fs').readFileSync(0,'utf8'));
    const log = x => console.log(JSON.stringify(x));
    """ + body], text=True, cwd=ROOT, input=json.dumps(value), capture_output=True, timeout=20)
    if res.returncode:
        raise ValueError("Browser data contract rejected")
    return json.loads(res.stdout)


def get(path):
    with urlopen(Request(BASE+path, headers={"Origin": "https://example.org"}), timeout=20) as response:
        if response.headers.get("Access-Control-Allow-Origin") != "*":
            raise ValueError("Check browser origin policy")
        return json.load(response)


def validate():
    specs = js("log(F.keys.map(s=>[F.pair(s),F.tick(s),F.barsPath(s,'15m')]))")
    raw = get("exchangeInfo")
    print("Supported directory", js("log(AtlasInstruments.directory(x).size)", raw), flush=True)
    info = {r["symbol"]: r for r in raw["symbols"]}
    for s, tick, _ in specs:
        r = info[s]
        assert r["status"] == "TRADING" and r["quoteAsset"] == "USDT"
        assert r["contractType"] in ("PERPETUAL", "TRADIFI_PERPETUAL")
        assert float(next(t["tickSize"] for t in r["filters"] if t["filterType"] == "PRICE_FILTER")) == tick
    print("Contracts and price increments", len(specs), flush=True)
    count = js("log(Object.keys(F.snapshots(x)).length)", get("ticker/24hr"))
    print("24h snapshots", count, flush=True)
    assert count == len(specs)
    for s, _, path in specs:
        n = js("log(F.parseBars(x,'15m').length)", get(path))
        print(s, "15m bars", n, flush=True)


async def collect(url):
    events = []
    async with connect(url, open_timeout=18, close_timeout=3) as ws:
        async with asyncio.timeout(30):
            start = time.monotonic()
            while time.monotonic()-start < 16:
                events.append([json.loads(await ws.recv()), time.time_ns()//1000000])
    return events


async def streams():
    s = 'BTCUSDT.P'
    bars = get(js("log(F.barsPath(x,'15m'))", s))
    timestamp = time.time_ns()//1000000
    urls = js("log(F.topics(x))", s)
    urls[0] += "/btcusdt@kline_15m"
    data, depth = await asyncio.gather(*map(collect, urls))
    summary = js("""
    let rows=F.parseBars(x.bars,'15m',x.timestamp);
    const counts={kline:0}, symbols=new Set();
    for(const [msg,now] of x.events){
      if(msg.stream==='btcusdt@kline_15m'){
        rows=F.apply(rows,msg.data,x.s,'15m',now);counts.kline++;continue;
      }
      const a=F.packet(msg,x.s,now);
      if(!a)continue;
      counts[a.kind]=(counts[a.kind]||0)+1;
      if(a.kind==='quote')symbols.add(a.s);
    }
    log({...counts,distinct:symbols.size});
    """, dict(events=data+depth, bars=bars, timestamp=timestamp, s=s))
    print("16s stream", summary, flush=True)
    assert all(summary.get(k) for k in ("kline", "quote", "trade", "book", "mark"))


if __name__ == "__main__":
    validate()
    asyncio.run(streams())
