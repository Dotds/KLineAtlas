// Share one causal engine between account jobs, the browser and the offline edition.
require('../../engine.js');
const {rows,tick} = JSON.parse(require('node:fs').readFileSync(0,'utf8'));
const events=AtlasEngine.analyse(rows,tick).events.map(({kind,t,c,title,i,zone:z,ratio,atr,origin})=>({
  kind,t,c,title,i,ratio,atr,low:z.low,high:z.high,side:z.side,a:rows[z.a].t,b:rows[z.b].t,
  origin:origin==null?null:rows[origin].t,confirmed:rows[i].end,
  threshold:z.side==='h'?z.high+.1*atr:z.low-.1*atr
}));
process.stdout.write(JSON.stringify(events));
