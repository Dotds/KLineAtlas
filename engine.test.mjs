import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import './feeds.js';
import './demo.js';
import './engine.js';
const {analyse,volume}=AtlasEngine;
const r=AtlasDemo.make(0,3,0);
const main=e=>e.zone.a===24&&e.zone.b===50;
const sequence=rows=>analyse(rows).events.filter(main).map(e=>[e.i,e.kind]);
test('CSV fixture round trips, pivots confirmed two bars later',()=>{
  assert.deepEqual(AtlasFeed.parseCSV(readFileSync(new URL('example.csv',import.meta.url),'utf8')),r);
  assert.deepEqual(sequence(r),[[52,'resistance'],[66,'up'],[72,'hold']]);
  assert.deepEqual(sequence(AtlasDemo.make(0,3,1)),[[52,'resistance'],[66,'up'],[72,'fail']]);
});
test('every prefix agrees with full history across 180 series',()=>{
  for(let j=0;j<9;j++)for(let p=0;p<10;p++)for(const variant of [0,1]){
    const rows=AtlasDemo.make(j,p,variant);
    AtlasFeed.series(rows);
    const {events}=analyse(rows);
    for(let k=1;k<=rows.length;k++)
      assert.deepEqual(analyse(rows.slice(0,k)).events,events.filter(e=>e.i<k));
  }
});
test('wick, partial candle and small close do not confirm a break',()=>{
  const before=r.slice(0,66),bar=r[66];
  const z=analyse(before).zones.find(z=>z.a===24);
  for(const revised of [{...bar,closed:false},{...bar,c:z.high},{...bar,c:z.high+0.01}]){
    assert.deepEqual(sequence([...before,revised]),[[52,'resistance']]);
  }
});
test('reflection preserves failure, retest and expiry timing',()=>{
  const mirror=rows=>rows.map(b=>({...b,o:200000-b.o,c:200000-b.c,h:200000-b.l,l:200000-b.h}));
  assert.deepEqual(sequence(mirror(r)),[[52,'support'],[66,'down'],[72,'reject']]);
  assert.equal(sequence(mirror(AtlasDemo.make(0,3,1))).at(-1)[1],'recover');
  const flat=r.map((b,i)=>i>66?{...b,o:100000,c:100000,l:100000,h:100000}:b);
  assert.deepEqual(sequence(flat).at(-1),[76,'expire']);
  const late=flat.slice();late[77]=r[72];
  assert.deepEqual(sequence(late),sequence(flat));
});
test('one retest per breakout and a subsequent failure stays in history',()=>{
  const changed=r.slice();changed[73]=r[72];changed[74]=r[40];
  assert.deepEqual(sequence(changed).slice(2),[[72,'hold'],[74,'fail']]);
});
test('volume compares previous 20, handles null or zero, price only is valid',()=>{
  assert.ok(volume(r,66)>1.5);
  for(const v of [0,null]){
    const rows=r.map(b=>({...b,v}));
    assert.equal(volume(rows,66),null);
    assert.deepEqual(sequence(rows),sequence(r));
  }
});
test('overlapping zones of a given side are collapsed and edges frozen',()=>{
  for(let i=1;i<81;i++){
    const {zones}=analyse(r.slice(0,i));
    for(const z of zones)for(const q of zones)
      assert.ok(z===q||z.side!==q.side||z.low>q.high||q.low>z.high);
  }
  const events=analyse(r).events.filter(main);
  for(const e of events)assert.deepEqual(e.zone,events[0].zone);
});
