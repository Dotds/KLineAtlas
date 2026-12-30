import test from "node:test";
import assert from "node:assert/strict";
import "./t-engine.js";
const E=globalThis.TEngine,step=900000;
const base={o:100,h:102,l:98,c:100,v:200,closed:true};
const top={o:101,h:102.3,l:99.4,c:99.8}, bottom={o:99,h:100.6,l:97.7,c:100.2};
function feed(last=top) {
  const rows=Array.from({length:80},(_,i)=>({...base,t:i*step}));
  Object.assign(rows.at(-1),last);
  return {rows,step,asOf:80*step,fetched:80*step};
}
const mark={price:102,step,at:76*step+1,high:102,low:98};
test("confirmed rejection, independent of current wick and future data",()=>{
  const d=feed(), snap=E.analyse(d);
  assert.equal(snap.kind,"sell");
  assert.equal(snap.p.high,102);
  d.rows.push({...base,t:80*step,h:500,l:30,c:44,closed:false});
  assert.deepEqual(E.analyse(d).p,snap.p);
  assert.equal(E.analyse(d).kind,"sell");
  d.rows.at(-1).closed=true;
  assert.deepEqual(E.history(d.rows).events[0],snap.p);
});
test("no buy without a prior manual fill or with insufficient or negative net spread",()=>{
  const d=feed(bottom);
  assert.equal(E.analyse(d).p.kind,"lower");
  assert.equal(E.analyse(d).kind,"wait");
  assert.equal(E.analyse(d,undefined,mark).kind,"buy");
  for (const price of [100.3,99]) assert.equal(E.analyse(d,undefined,{...mark,price}).kind,"wait");
  assert.equal(E.analyse(d,undefined,{...mark,at:79*step+1}).kind,"wait");
  assert.equal(E.analyse(d,undefined,{...mark,step:300000}).kind,"invalid");
});
test("both legs pay cost, extra cushion, nonfinite settings blocked",()=>{
  const c=E.thresholds(100,{fee:.05,slip:.05,min:.2});
  assert.ok(Math.abs(c.net(100)+.2)<1e-9);
  assert.ok(Math.abs(c.net(c.maxBuy)-.2)<1e-9);
  assert.equal(E.analyse(feed(),{fee:.05,slip:0,min:4}).kind,"wait");
  assert.throws(()=>E.thresholds(NaN)); assert.throws(()=>E.thresholds(1,{fee:-1}));
});
test("record remains invalid after a break even if the market reverses",()=>{
  for(const close of [97,104]){
    const d=feed(bottom);
    Object.assign(d.rows[77],{c:close,h:104,l:97});
    assert.equal(E.analyse(d,undefined,mark).kind,"invalid");
  }
  assert.equal(E.analyse(feed(bottom),undefined,{...mark,at:50*step}).kind,"invalid");
  assert.equal(E.analyse(feed({h:105,c:104})).kind,"pause");
  assert.equal(E.analyse(feed({...top,l:96})).kind,"pause");
  assert.equal(E.analyse(feed({...top,v:0})).kind,"pause");
});
test("no stale, future, partial or gapped decisions",()=>{
  const d=feed();
  assert.ok(E.fresh(d,d.asOf+100));
  assert.ok(!E.fresh(d,d.asOf+65000));
  assert.ok(!E.fresh({...d,fetched:d.asOf+step},d.asOf+step));
  assert.ok(!E.fresh(d,d.asOf-1));
  d.rows[44].closed=false;assert.throws(()=>E.analyse(d));
  d.rows.splice(44,1);assert.throws(()=>E.analyse(d));
});
