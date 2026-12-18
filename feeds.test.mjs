import test from 'node:test';
import assert from 'node:assert/strict';
import './feeds.js';
const F=globalThis.AtlasFeed,t=Date.UTC(2025,0,1);
const row=(i=0)=>[t+i*60000,'10','12','9','11','8',t+(i+1)*60000-1];
const event=(i,x)=>({E:t+i*60000+3000,e:'kline',s:'BTCUSDT',k:{i:'1m',s:'BTCUSDT',t:t+i*60000,T:t+(i+1)*60000-1,o:'10',h:'12',l:'9',c:'10.5',v:'9',x}});
const change=(a,i,p)=>F.update(a,event(i,p),'BTCUSDT','1m');
test('forming bar, close, duplicates and out-of-order updates',()=>{
 const a=F.history([row(),row(1)],'1m',t+90000);
 assert.deepEqual(a.map(b=>b.closed),[true,false]);
 const b=change(a,1,true);
 assert.equal(b[1].c,10.5);assert.equal(b[1].closed,true);
 assert.equal(change(b,1,false),b);assert.equal(change(b,0,true),b);
 assert.equal(change(b,2,false).length,3);
 assert.throws(()=>change(a,2,false),/缺口/);
 assert.throws(()=>change(b,3,false),/缺口/);
 assert.throws(()=>F.update(a,event(1,true),'ETHUSDT','1m'));
});
test('bad bars, gaps and calendar months',()=>{
 assert.throws(()=>F.history([row(),row(2)],'1m'));
 const r=row();r[2]=5;assert.throws(()=>F.history([r],'1m'));
 assert.equal(F.next(Date.UTC(2024,1,1),'1M'),Date.UTC(2024,2,1));
});
test('CSV validates absolute time, duplicate rejection and missing volume',()=>{
 const h='time,open,high,low,close,volume\n',r='2025-01-01T08:00:00+08:00,10,12,8,9,';
 assert.equal(F.parseCSV(h+r)[0].t,t);assert.equal(F.parseCSV(h+r)[0].v,null);
 assert.throws(()=>F.parseCSV(h+r+'\n'+r));assert.throws(()=>F.parseCSV(h+r+'-1'));
 assert.throws(()=>F.parseCSV(h+r.replace('+08:00','')));
});
test('gold snapshots do not become bars',()=>{
 const x=F.snapshot({symbol:'XAU',price:2000,updatedAt:new Date(t).toISOString()},t+61000);
 assert.ok(x.stale);assert.equal(x.o,undefined);
 assert.throws(()=>F.snapshot({symbol:'XAU',price:0},t));
});
test('subscription ignores cancelled requests and closes after a gap',async()=>{
 const raw=row();const now=Math.floor(Date.now()/60000)*60000;
 raw[0]=now;raw[6]=now+59999;
 const old=globalThis.fetch,ws=globalThis.WebSocket;let sock;
 globalThis.fetch=async()=>Response.json([raw]);
 globalThis.WebSocket=class {constructor(){sock=this}close(){this.disposed=true}};
 try{
  const states=[],later=()=>new Promise(ok=>setImmediate(ok));
  const close=F.connect('BTCUSDT','1m',a=>states.push(a.state));
  close();await later();assert.deepEqual(states,['loading']);
  const stop=F.connect('BTCUSDT','1m',a=>states.push(a.state));await later();
  const message=event(0,false);message.E=Date.now();message.k.t=now;message.k.T=now+59999;
  sock.onmessage({data:JSON.stringify(message)});assert.equal(states.at(-1),'stream');
  message.E++;message.k.t+=120000;message.k.T+=120000;
  sock.onmessage({data:JSON.stringify(message)});assert.equal(states.at(-1),'paused');
  assert.equal(sock.disposed,true);stop();
 }finally{globalThis.fetch=old;globalThis.WebSocket=ws}
});
