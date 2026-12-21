import {test} from 'node:test';
import assert from 'node:assert/strict';
import './feeds.js';
import './instruments.js';
import './perps.js';
const F=AtlasPerps,s='BTCUSDT.P',time=Date.UTC(2026,6,5,0,1,10);
test('25 USDT-M perpetual keys never resolve as spot',()=>{
  const all='SOXL PONS MU MINIMAX MON BTW MRNA XAU INTC NVDA ZHIPU BTC CRCL ETH SOL BNB XRP DOGE AAPL TSLA MSFT AMZN META GOOGL AMD'.split(' ').map(k=>k+'USDT.P');
  assert.deepEqual(F.keys.slice().sort(),all.sort());
  assert.equal(F.tick('MONUSDT.P'),.000001);
  assert.equal(F.tick('PONSUSDT.P'),.0001);
  assert.throws(()=>F.barsPath('BTCUSDT','1m'));
  assert.throws(()=>F.barsPath(s,'1min'));
  assert.match(F.barsPath(s,'1M'),/BTCUSDT&interval=1M/);
  assert.equal(F.topics(null).length,1);
  const [market,book]=F.topics(s);
  assert.equal(market.match(/@miniTicker/g).length,25);
  assert.match(market,/market\/stream.*btcusdt@aggTrade/);
  assert.match(book,/public\/stream.*btcusdt@depth5@500ms/);
});
test('snapshots exclude dated contracts and stale prices',()=>{
  const q={symbol:'PONSUSDT',openPrice:'0.15',lastPrice:'0.16',closeTime:time};
  const snap=F.snapshots([q,{...q,symbol:'BTCUSDT_270326'}],time);
  assert.deepEqual(Object.keys(snap),['PONSUSDT.P']);
  assert.equal(snap['PONSUSDT.P'].price,.16);
  assert.throws(()=>F.snapshots([q],time+95000));
});
test('book, aggregated trades, mark and miniTicker validate venue, clock and symbol',()=>{
  const run=(name,fields)=>F.packet({stream:'btcusdt@'+name,data:{s:'BTCUSDT',st:1,E:time,...fields}},s,time);
  const q={c:'120',o:'110',e:'24hrMiniTicker'};
  assert.equal(run('miniTicker',q).value.price,120);
  assert.equal(run('miniTicker',{...q,st:2}),undefined);
  assert.equal(run('miniTicker',{...q,s:'MUUSDT'}),undefined);
  assert.equal(run('miniTicker',{...q,E:time-18000}),undefined);
  const book={e:'depthUpdate',u:1,b:[9,8,7,6,5].map(p=>[p,1]),a:[10,11,12,13,14].map(p=>[p,1])};
  assert.equal(run('depth5@500ms',book).value.bids.length,5);
  assert.equal(run('depth5@500ms',{...book,a:book.b}),undefined);
  assert.equal(run('aggTrade',{e:'aggTrade',a:10,m:true,p:9,q:3,T:time}).value.buy,false);
  const mark=run('markPrice@1s',{e:'markPriceUpdate',p:11,i:10,r:'-0.0001',T:time+3000});
  assert.equal(mark.kind,'mark');assert.equal(mark.value.rate,-.0001);
});
test('native candles remain contiguous, reject an old update or spot key',()=>{
  const t=time-70000;
  const rows=F.parseBars([0,1].map(n=>[t+n*60000,4,6,3,5,8,t+n*60000+59999]),'1m',time);
  const k={s:'BTCUSDT',i:'1m',t:t+60000,T:t+119999,o:4,h:6,l:3,c:6,v:10,x:false};
  const msg={e:'kline',E:time,s:k.s,k};
  assert.equal(F.apply(rows,msg,s,'1m',time).at(-1).c,6);
  assert.throws(()=>F.apply(rows,msg,s,'1m',time+20000));
  assert.throws(()=>F.apply(rows,msg,'BTCUSDT','1m',time));
  assert.throws(()=>F.apply(rows,msg,'NVDAUSDT.P','1m',time));
});
test('stopped HTTP loads never open or update a chart',async()=>{
  const original=global.fetch;let finish;
  try{
    global.fetch=()=>new Promise(resolve=>finish=resolve);
    let calls=0;const stop=F.connect(s,'15m',()=>calls++);
    stop();finish({ok:true,json:async()=>[]});
    await new Promise(r=>setImmediate(r));assert.equal(calls,0);
  }finally{global.fetch=original}
});
test('a ticking symbol cannot hide another symbol outage during REST repair',async()=>{
  const originals=[global.fetch,global.WebSocket,global.setTimeout,global.clearTimeout,Date.now];
  let now=time,ws,requests=0,stop;
  const received=[],timers=[];
  try{
    Date.now=()=>now;
    global.setTimeout=(fn,delay)=>{timers.push({fn,delay});return timers.length};
    global.clearTimeout=()=>{};
    global.WebSocket=class{constructor(){ws=this}close(){}};
    global.fetch=async()=>{requests++;return {ok:true,json:async()=>['BTCUSDT','ETHUSDT'].map(symbol=>({symbol,openPrice:90,lastPrice:100,closeTime:now}))}};
    stop=F.subscribe(null,e=>received.push(e));
    await new Promise(done=>setImmediate(done));
    now+=30000;
    ws.onmessage({data:JSON.stringify({stream:'btcusdt@miniTicker',data:{s:'BTCUSDT',e:'24hrMiniTicker',E:now,c:'125',o:'99'}})});
    received.length=0;
    await timers.find(t=>t.delay===30000).fn();
    assert.equal(requests,2);assert.deepEqual(received.map(e=>e.s),['ETHUSDT.P']);
    assert.equal(received[0].value.snapshot,true);
  }finally{
    stop?.();[global.fetch,global.WebSocket,global.setTimeout,global.clearTimeout,Date.now]=originals;
  }
});
