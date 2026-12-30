import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {createDesk} from './t-desk.mjs';
test('private API is single-origin, read-only, fixed routes and field-limited',async t=>{
  let reads=0,barCalls=0;
  const long={instId:'TEST-USDT-SWAP',ccy:'USDT',instType:'SWAP',contracts:'2',lever:'3',avgPx:'101',markPx:'99',upl:'-4',mgnMode:'isolated',side:'long',posId:'hidden'};
  const server=createDesk({folder:new URL('./',import.meta.url),
    provider:async()=>({readOnly:++reads===1,demo:false,asOf:{SWAP:new Date().toISOString()},positions:[long,{...long,side:'short'}]}),
    publicData:async()=>{barCalls++;return {rows:[]}}});
  server.listen(0,'127.0.0.1');await once(server,'listening'); t.after(()=>server.close());
  const home='http://127.0.0.1:'+server.address().port;
  const url=home+'/t-api/positions';
  const page=await (await fetch(home+'/t.html')).text();
  const token=page.match(/content="([a-f0-9]{48})"/)[1];
  const headers={'x-atlas':token,Origin:home},opts={method:'POST',headers};
  for (const variant of [{},{method:'POST'},{...opts,headers:{...headers,Origin:'https://invalid.test'}},{...opts,body:'x'}])
    assert.equal((await fetch(url,variant)).status,403);
  assert.equal(reads,0);
  const r=await fetch(url,opts);assert.equal(r.headers.get('cache-control'),'no-store');
  assert.equal(r.headers.get('access-control-allow-origin'),null);
  const snap=await r.json();
  assert.equal(snap.items.length,1);assert.equal(snap.excluded,1);
  assert.equal(snap.items[0].pnl,-4);assert.ok(!JSON.stringify(snap).includes('hidden'));
  assert.equal((await fetch(url,opts)).status,503);
  assert.equal((await fetch(home+'/t-api/orders',opts)).status,405);
  assert.equal((await fetch(home+'/t-api/candles?id=TEST-USDT-SWAP&frame=15m',opts)).status,200);
  assert.equal((await fetch(home+'/t-api/candles?id=ERROR&frame=15m',opts)).status,400);
  assert.equal(barCalls,1);
  assert.equal((await fetch(home+'/t-desk.mjs')).status,404);
});
