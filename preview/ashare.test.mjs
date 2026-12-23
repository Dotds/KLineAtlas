import { test } from "node:test";
import assert from "node:assert/strict";
import "./ashare.js";

const cn = AShare, symbol = "000001.SH", frame = "15m";
const t = Date.parse("2026-01-05T11:15:00+08:00"), span = 900000;
const bar = (u, closed = false) => ({ t:u, end:u+span, closed, o:7, h:9, l:6, c:8, v:1 });
const quote = { t, price:8, normal:true, pushed:true };
const packet = { symbol, frame, rows:[bar(t-span,true), bar(t)], quote };
const pane = () => ({ frame, rows:[] });
const send = (p, data, now=t) => cn.apply(p, symbol, {symbol,frame,...data}, now);

test("Shanghai composite and Ping An never share an identifier", () => {
  for (const s of [symbol, "000688.SH", "399001.SZ", "399006.SZ"])
    assert.equal(cn.instrument(s).kind, "index");
  assert.equal(cn.instrument("000001").id,"000001.SZ");
  assert.equal(cn.instrument("sh603728").id,"603728.SH");
  assert.equal(cn.instrument("300750").id,"300750.SZ");
  for (const s of ["603728.SZ","700.HK","BTCUSDT","600000.SH&frame=1d","900000","../"])
    assert.equal(cn.instrument(s),undefined);
  assert.ok(!cn.instrument(symbol).actions.includes("notify"));
});

test("delays, stale snapshots and suspended quotes never label as push", () => {
  const p = pane();
  send(p,structuredClone(packet));
  assert.equal(p.status,"ok");
  assert.equal(cn.status(p.quote,t),"推送");
  assert.equal(cn.status({...quote,pushed:false},t),"快照");
  send(p,{},t+30001);
  assert.equal(p.status,"stale");
  assert.match(cn.status(p.quote,t+900000),/滞后 15 分/);
  send(p,{quote:{...quote,t:t-1,price:7}});
  assert.equal(p.quote.price,8);
  send(p,{quote:{...quote,normal:false}});
  assert.equal(p.status,"stale");
});

test("lunch is permitted, gaps and delayed bars pause interpretation", () => {
  const p = pane(), pm = t + 7*span;
  send(p,structuredClone(packet));
  send(p,{quote:{...quote,t:pm}},pm);
  assert.equal(p.status,"stale");
  send(p,{bar:bar(pm)},pm);
  assert.equal(p.status,"ok");
  assert.equal(p.rows.at(-2).closed,true);
  send(p,{bar:bar(pm+2*span)},pm+2*span);
  assert.equal(p.status,"gap");
});

test("identity, price, end and finality checks reject corrupted updates", () => {
  for (const data of [{symbol:"399001.SZ"}, {frame:"1m"}, {quote:{...quote,t:t+6000}},
    {quote:{...quote,price:NaN}}, {rows:[]}, {rows:[bar(t,true)]},
    {rows:[bar(t),bar(t)]}, {rows:[{...bar(t),v:-1}]}, {rows:[{...bar(t),l:12}]}])
    assert.throws(() => send(pane(),data));
  const p = pane();
  send(p,structuredClone(packet));
  send(p,{bar:bar(t,true)},t+span);
  send(p,{bar:{...bar(t),c:7}},t+span);
  assert.equal(p.rows.at(-1).c,8);
  assert.equal(p.rows.at(-1).closed,true);
});

test("no remote request from a static page, late callbacks cannot write on switch", tcase => {
  const p = pane(), S = {current:cn.instrument(symbol),epoch:1};
  const env = {
    location:{origin:"https://test.invalid",hash:"#cn=603728.SH"},
    document:{hidden:false,documentElement:{dataset:{ashare:"local"}}},
    S, first:()=>p, query:o=>new URLSearchParams(o).toString(), render(){},
    disconnect(){ S.feed?.close(); S.feed = null; clearTimeout(S.paint); },
    EventSource:class { constructor(url){ this.url=url; env.es=this; } close(){ this.closed=true; } },
  };
  const keys=Object.keys(env);
  Object.assign(globalThis,env);
  tcase.after(()=>{env.disconnect(); for(const key of keys) delete globalThis[key];});
  assert.equal(cn.initial(),undefined);
  cn.connect();
  assert.equal(env.es,undefined);
  location.origin="http://127.0.0.1:8765";
  assert.equal(cn.initial().id,"603728.SH");
  cn.connect();
  assert.match(env.es.url,/symbol=000001.SH&frame=15m/);
  S.epoch++;
  env.es.onmessage({data:JSON.stringify(packet)});
  assert.equal(S.quote,null);
  env.disconnect();
  assert.equal(env.es.closed,true);
  cn.connect();
  env.es.onmessage({data:JSON.stringify({error:"credentials"})});
  assert.equal(S.feed,null);
  assert.match(p.note,/凭据/);
  assert.equal(p.rows.length,0);
});
