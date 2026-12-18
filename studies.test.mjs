import {test} from 'node:test';
import assert from 'node:assert/strict';
import './engine.js';
import './feeds.js';
import './studies.js';
const S=AtlasStudies,t=Date.UTC(2026,11,17,1,30);
const bar=(i,o=10,c=10,v=20)=>({t:t+i*60000,o,c,l:Math.min(o,c)-.1,h:Math.max(o,c)+.1,v,closed:true});
test('session price and average use only available turnover and volume',()=>{
  const a=AtlasFeed.history([[t,10,12,9,11,2,t+59999,21],[t+60000,12,13,11,12,1,t+119999,12]],'1m',t+122000);
  const s=S.intraday(a,'cn');
  assert.equal(s.mean.at(-1),11);assert.equal(s.estimated,false);
  assert.equal(s.base,10);assert.equal(s.clock(0),'09:30');
  assert.equal(S.intraday([bar(0,1,1,null)]).mean[0],null);
  assert.equal(S.intraday([bar(0)]).estimated,true);
  const raw={s:'BTCUSDT',e:'kline',E:t+120000,k:{s:'BTCUSDT',t:t+120000,T:t+179999,i:'1m',o:12,c:13,l:11,h:14,v:1,q:'12.1',x:false}};
  const b=AtlasFeed.update(a,raw,'BTCUSDT','1m');
  assert.equal(b[2].turnover,12.1);
});
test('A shares compress lunch, reset VWAP and use a prior close only when supplied',()=>{
  const r=[bar(-1111,8,8),bar(0),bar(119),bar(210),bar(329)];
  const a=S.intraday(r,'cn');
  assert.equal(a.begin,1);assert.equal(a.base,8);assert.equal(a.mean[1],10);
  assert.ok(Math.abs(a.pos[3]-a.pos[2]-1/240)<1e-9);
  assert.equal(S.intraday(r.slice(1),'cn').note,'开盘');
  assert.equal(S.intraday(r.slice(2),'cn').note,'起点');
});
test('a rolling intraday view has a stable number of minutes independent of candle zoom',()=>{
  const r=Array.from({length:499},(_,i)=>bar(i));
  const a=S.intraday(r,'rolling',360);
  assert.equal(a.begin,139);assert.equal(a.pos[139],0);assert.equal(a.pos.at(-1),1);
  assert.equal(S.intraday(r.slice(0,120),'rolling',60).begin,60);
});
test('provisional resistance breach retracts before close without creating an event',()=>{
  const r=Array.from({length:24},(_,i)=>bar(i));
  const res={atr:1,zones:[{side:'h',low:11,high:11.5,at:15}],events:[]};
  const v={...bar(24,10,12,40),closed:false};
  const x=S.inspect([...r,v],res);
  assert.equal(x.title,'上破压力');assert.equal(x.volume,'放量');
  assert.equal(x.zone.trigger,11.52); // 0.1 × the preceding 14 ranges of 0.2
  assert.equal(S.inspect([...r,{...v,c:10.5}],res).title,'冲高回落');
  assert.equal(S.inspect([...r,{...v,closed:true}],res).zone,false);
  assert.deepEqual(res.events,[]);
});
test('missing volume and incomplete moving averages are never invented',()=>{
  const a=S.inspect([bar(0,10,10,null)],{atr:0,zones:[]});
  assert.deepEqual(a.ma,[null,null,null]);assert.equal(a.ratio,null);assert.equal(a.high,null);
  assert.equal(S.shape({...bar(0),l:8}),'长下影');
});
