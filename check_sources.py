"""Optional public contract test, no account required. Only summaries leave memory."""
import asyncio
import json
from pathlib import Path
import subprocess
import time
from urllib.request import urlopen

BASE = Path(__file__).resolve().parent


def js(program, value=None):
    proc = subprocess.run(["node", "-e", """require('./feeds.js');require('./market.js');
    const M=AtlasMarket,x=JSON.parse(require('node:fs').readFileSync(0,'utf8'));
    """ + program], cwd=BASE, capture_output=True, text=True, input=json.dumps(value), timeout=15)
    if proc.returncode:
        raise ValueError("provider contract rejected")
    return json.loads(proc.stdout)


def stocks():
    cases = [("600519.SH", "5m", "sh600519"), ("700.HK", "1d", "hk00700"), ("AAPL.US", "1d", "usAAPL.OQ")]
    for symbol, frame, code in cases:
        url = ("https://ifzq.gtimg.cn/appstock/app/kline/mkline?param="+code+",m5,,150" if frame=="5m"
               else "https://web.ifzq.gtimg.cn/appstock/app/fqkline/get?param="+code+",day,,,150,")
        try:
            with urlopen(url, timeout=16) as resp:
                count = js("console.log(M.parseBars(...x).length)",[json.load(resp),symbol,frame,code])
        except Exception as e:
            yield {"case":symbol, "error":type(e).__name__,"status":getattr(e,"code",None)}
            continue
        yield {"case":symbol, "frame":frame, "bars":count}
    with urlopen("https://qt.gtimg.cn/q=sh600519,hk00700,usAAPL", timeout=16) as resp:
        data = resp.read().decode("gb18030")
    count = js("console.log(Object.keys(M.parseQuotes(...x)).length)", [data, [v[0] for v in cases]])
    if count != len(cases):
        raise ValueError("missing stock snapshots")
    yield {"snapshots":count}


async def socket_test():
    from websockets.asyncio.client import connect
    url = js("console.log(JSON.stringify(M.socketURL(['BTCUSDT','ETHUSDT'],'BTCUSDT')))")
    packets = []
    async with connect(url,open_timeout=15,close_timeout=4,max_queue=1024) as ws:
        async with asyncio.timeout(22):
            start = time.monotonic()
            while time.monotonic()-start < 9 and len(packets)<20000:
                msg = json.loads(await ws.recv())
                packets.append([msg, time.time_ns()//1000000])
    counts = js("""
    const out={};for(const [p,t] of x){
      const a=M.packet(p,['BTCUSDT','ETHUSDT'],'BTCUSDT',t);
      if(a)out[a.kind]=(out[a.kind]||0)+1;
    }console.log(JSON.stringify(out))""",packets)
    if not all(counts.get(k) for k in ("trade","book","quote")):
        raise ValueError("incomplete stream")
    return counts


if __name__ == "__main__":
    errors = 0
    try:
        for row in stocks():
            print(json.dumps(row), flush=True)
            errors += int("error" in row)
    except Exception as e:
        errors += 1
        print("snapshot",type(e).__name__,getattr(e,"code",""))
    print(json.dumps(asyncio.run(socket_test())))
    raise SystemExit(bool(errors))
