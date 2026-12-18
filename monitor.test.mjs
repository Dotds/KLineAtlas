import {test} from 'node:test';
import assert from 'node:assert/strict';
import './demo.js';
import './engine.js';
import './monitor.js';
test('only a new closed bar triggers a volume breakout once',()=>{
  const r=AtlasDemo.make(0,3,0),m=AtlasMonitor.create();
  const observe=v=>m.feed(v,AtlasEngine.analyse(v),{levels:false});
  assert.deepEqual(observe(r.slice(0,66)),[]);
  assert.deepEqual(observe([...r.slice(0,66),{...r[66],closed:false}]),[]);
  assert.ok(observe(r.slice(0,67)).some(e=>e.title==='放量突破确认'));
  assert.deepEqual(observe(r.slice(0,67)),[]);
});
test('price proximity is de-duplicated per zone',()=>{
  const m=AtlasMonitor.create(),r=[{t:10,c:90,closed:true}],state={events:[],zones:[{side:'h',low:100,high:101}]};
  assert.deepEqual(m.feed(r,state),[]);
  r.push({t:20,c:99.9,closed:false});
  assert.equal(m.feed(r,state)[0].title,'接近压力');
  assert.deepEqual(m.feed(r,state),[]);
});
test('watch thresholds skip initial quotes, repeated crossings and invalid input',()=>{
  const f=AtlasMonitor.crossing;
  assert.equal(f(null,32,30),'');assert.equal(f(30,31,30),'');
  assert.equal(f(29,30,30),'上穿目标价');assert.equal(f(31,29,30),'下穿目标价');
});
