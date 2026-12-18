"""Optional, public endpoints only. Send prices through a pipe, print only counts."""
import json
import subprocess
import time
import urllib.request
from pathlib import Path

if __name__ == "__main__":
    def get(url):
        with urllib.request.urlopen(url,timeout=20) as r:
            return json.load(r)
    candles = get("https://data-api.binance.vision/api/v3/klines?symbol=BTCUSDT&interval=1m&limit=500")
    clock = time.time_ns()//1000000
    quote = get("https://api.gold-api.com/price/XAU")
    code = """
      require('./feeds.js');
      const [raw,t,gold] = JSON.parse(require('node:fs').readFileSync(0,'utf8'));
      const rows = AtlasFeed.history(raw,'1m',t);
      const snap = AtlasFeed.snapshot(gold);
      if (rows.length < 2) throw Error('insufficient bars');
      console.log(JSON.stringify({rows:rows.length,closed:rows.filter(x=>x.closed).length,
        ageSeconds:Math.round((Date.now()-snap.t)/1000),stale:snap.stale}));
    """
    subprocess.run(["node","-e",code],cwd=Path(__file__).resolve().parent,
                   input=json.dumps([candles,clock,quote]),text=True,check=True)
