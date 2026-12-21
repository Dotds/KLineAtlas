"""Optional public contract test, no account required. Only summaries leave memory."""
import json
from pathlib import Path
import subprocess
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
    cases = [("600519.SH", "5m", "sh600519"), ("700.HK", "1d", "hk00700"), ("300750.SZ", "5m", "sz300750")]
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
    with urlopen("https://qt.gtimg.cn/q=sh600519,hk00700,sz300750", timeout=16) as resp:
        data = resp.read().decode("gb18030")
    count = js("console.log(Object.keys(M.parseQuotes(...x)).length)", [data, [v[0] for v in cases]])
    if count != len(cases):
        raise ValueError("missing stock snapshots")
    yield {"snapshots":count}


if __name__ == "__main__":
    errors = 0
    try:
        for row in stocks():
            print(json.dumps(row), flush=True)
            errors += int("error" in row)
    except Exception as e:
        errors += 1
        print("snapshot",type(e).__name__,getattr(e,"code",""))
    raise SystemExit(bool(errors))
