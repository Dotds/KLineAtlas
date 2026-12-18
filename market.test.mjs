import {test} from 'node:test';
import assert from 'node:assert/strict';
import './feeds.js';
import './market.js';
const m=AtlasMarket;
test('quoted stock identity, five levels and invalid symbol isolation',()=>{
  const a=Array(40).fill('');
  a[2]='600519';a[3]='15';a[4]='14';a[30]='20250804140500';
  for(let i=0;i<5;i++){a[9+i*2]=15-i;a[10+i*2]=20;a[19+i*2]=16+i;a[20+i*2]=10}
  const raw='v_sh600519="'+a.join('\x7e')+'";';
  const q=m.parseQuotes(raw,['600519.SH'])['600519.SH'];
  assert.equal(q.book.bids.length,5);assert.equal(q.price,15);
  assert.deepEqual(m.parseQuotes(raw,['600000.SH']),{});
  assert.equal(m.ref('700.HK'),'hk00700');
  assert.throws(()=>m.ref('??'));
});
test('New York standard/daylight time and Shanghai trading break',()=>{
  assert.equal(m.localTime('AAPL.US','2025-01-07 16:00:00'),Date.UTC(2025,0,7,21));
  assert.equal(m.localTime('AAPL.US','2025-07-07 16:00:00'),Date.UTC(2025,6,7,20));
  assert.equal(m.session('600519.SH',Date.UTC(2025,6,7,4)),'午休');
  assert.equal(m.session('700.HK',Date.UTC(2025,6,6,4)),'常规盘外');
});
test('stock minute timestamps refer to the start, OHLC order, no fake close',()=>{
  const raw={code:0,data:{sh600519:{m5:['0935','0940','0945'].map(t=>['20250206'+t,'10','11','12','9','100'])}}};
  const bars=m.parseBars(raw,'600519.SH','5m','sh600519');
  assert.equal(bars[0].t,Date.UTC(2025,1,6,1,30));
  assert.equal(bars[0].c,11);assert.equal(bars[0].h,12);
  assert.equal(bars[2].closed,false);
  assert.throws(()=>m.parseBars(raw,'600519.SH','15m','sh600519'));
  assert.ok(!m.frames('700.HK').includes('5m'));
  assert.ok(!m.frames('600519.SH','ths').includes('5m'));
});
test('book validation, buyer direction, stale messages and target checks',()=>{
  const now=Date.now(),watch=['BTCUSDT','ETHUSDT'];
  const packet=(t,x,s='btcusdt')=>m.packet({stream:s+'@'+t,data:x},watch,'BTCUSDT',now);
  const book={lastUpdateId:1,asks:[11,12,13,14,15].map(p=>[p,1]),bids:[10,9,8,7,6].map(p=>[p,2])};
  assert.equal(packet('depth5',book).value.asks.length,5);
  assert.equal(packet('depth5',book,'ethusdt'),undefined);
  book.asks.reverse();assert.equal(packet('depth5',book),undefined);
  const b={s:'BTCUSDT',E:now,T:now,t:87,p:8,q:1,m:true};
  assert.equal(packet('trade',b).value.buy,false);
  assert.equal(packet('trade',{...b,E:now-60000}),undefined);
  assert.equal(packet('miniTicker',{s:'ETHUSDT',E:now,c:'17',o:'18'},'ethusdt').value.prev,18);
  assert.equal(m.health('BTCUSDT',{t:now-16000},now),'过期');
});
test('discard a completed poll when the owner has switched instruments',async()=>{
  let emit,runs=0;
  const dispose=m.poll(()=>new Promise(resolve=>emit=resolve),1000,()=>runs++);
  dispose();emit({});await new Promise(resolve=>setImmediate(resolve));assert.equal(runs,0);
});

test('invalid and stale source clocks cannot qualify as fresh',()=>{
  assert.throws(()=>m.localTime('600519.SH','2025-02-30 14:00:00'));
  assert.throws(()=>m.localTime('AAPL.US','2025-06-20 25:00:00'));
  const now=Date.UTC(2025,6,7,6);
  assert.equal(m.health('600519.SH',{t:now-110000},now),'延迟');
  assert.equal(m.health('600519.SH',{t:now-7*86400000},now),'过期');
  assert.equal(m.health('XAU_USD',{t:now-61000},now),'过期');
});
