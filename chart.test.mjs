import {test} from 'node:test';
import assert from 'node:assert/strict';
import './demo.js';
import './engine.js';
import './studies.js';
import './chart.js';
const source=AtlasDemo.make(0,3,0);
function view(rows,props={}){
  const result=AtlasEngine.analyse(rows);
  return AtlasChart.draw({rows,result,width:756,height:405,limit:80,...props});
}
test('no premature annotation, correct click mapping and hidden layers',()=>{
  assert.doesNotMatch(view(source.slice(0,66)).svg,/回踩守住/);
  const chart=view(source);
  assert.match(chart.svg,/回踩守住/);
  for(let i=0;i<80;i++)assert.equal(chart.at(chart.x(i)),i);
  assert.doesNotMatch(view(source,{visible:[false,false,false,false]}).svg,/data-event/);
});
test('compact, flat, no volume, line and candle modes',()=>{
  for(const line of [true,false])for(const count of [1,2,36,80]){
    const chart=view(source.slice(0,count).map(b=>({...b,h:5,l:5,c:5,o:5,v:null})),{width:320,height:340,line});
    assert.doesNotMatch(chart.svg,/NaN|Infinity|undefined|VOL/);
  }
});
test('phone through widescreen layouts keep labels inside the plot and disjoint',()=>{
  for(const [width,height] of [[304,390],[375,456],[414,484],[765,638],[1120,739]]){
    for(const line of [false,true])for(const n of [40,66,69,73,80]){
      const r=source.slice(0,n);r[n-1]={...r[n-1],closed:false};
      const c=view(r,{width,height,line,limit:Math.round(width/11)});
      assert.ok(c.labels.some(l=>l.kind==='live'),[width,height,line,n].join('/'));
      for(const [k,a] of c.labels.entries()){
        assert.ok(a.l>=c.left&&a.l+a.w<=c.right&&a.h>=0&&a.h+a.height<=c.bottom+8);
        for(const b of c.labels.slice(k+1))
          assert.ok(a.l+a.w<=b.l||b.l+b.w<=a.l||a.h+a.height<=b.h||b.h+b.height<=a.h);
      }
      for(let i=c.start;i<=c.end;i++)assert.equal(c.at(c.x(i)),i);
      assert.match(c.guide(c.end),/stroke-dasharray/);
      assert.equal(c.guide(c.start-1),'');
    }
  }
});
test('intraday has symmetric change scale, optional average and no candle overlays',()=>{
  const r=source.map((b,i)=>({...b,t:source[0].t+i*60000}));
  const c=view(r,{line:true});
  assert.ok(Math.abs(c.y(r[0].o)-(c.top+c.bottom)/2)<.001);
  for(const pattern of [/dayShade/,/#da8a14/,/0.00%/])assert.match(c.svg,pattern);
  assert.doesNotMatch(c.svg,/data-kind="zone"|data-kind="ma"/);
  assert.doesNotMatch(view(r,{line:true,visible:[false,false,false,false,false]}).svg,/#da8a14|data-kind/);
  assert.doesNotMatch(view(r.map(b=>({...b,v:null})),{line:true}).svg,/#da8a14|VOL/);
});
test('pending retest and failure only become structural events at close',()=>{
  for(const s of [0,1]){
    const r=AtlasDemo.make(0,3,s).slice(0,73);
    const closed=AtlasEngine.analyse(r);
    const at=closed.events.find(e=>e.i===66&&e.kind==='up');
    const before=r.slice(0,67);before[66]={...before[66],closed:false};
    const zone=AtlasStudies.inspect(before,AtlasEngine.analyse(before)).zone;
    assert.equal(zone.trigger,at.zone.high+.1*at.atr);
    r[72]={...r[72],closed:false};
    const partial=AtlasEngine.analyse(r);
    const info=AtlasStudies.inspect(r,partial);
    assert.equal(info.retest.title,s?'突破承压':'回踩反弹');
    assert.equal(info.retest.origin,66);
    assert.ok(partial.events.every(e=>e.i<72));
    assert.equal(closed.events.find(e=>e.i===72).kind,s?'fail':'hold');
  }
});
test('wide, compact and multi-panel candles always fill both directions, including the open bar',()=>{
  const rows=[{...source[0],o:10,h:13,l:9,c:12},{...source[1],o:12,h:13,l:9,c:10,closed:false}];
  for(const [width,mini] of [[960,false],[320,false],[390,true]]){
    const {svg}=view(rows,{width,mini});
    const bodies=[...svg.matchAll(/<rect [^>]*?fill="([^"]+)" stroke="(var\(--candle-\w+\))"/g)];
    assert.deepEqual(bodies.map(m=>m[1]),['var(--candle-up)','var(--candle-down)']);
    assert.ok(bodies.every(m=>m[1]===m[2]));
  }
});

test('workspace clock labels are consistent across axis and crosshair without changing candle timestamps',()=>{
  const rows=source.slice(0,5),before=JSON.stringify(rows);
  const chart=view(rows,{timeLabel:()=> '2026-12-22 02:57'});
  assert.match(chart.svg,/>02:57</);
  assert.match(chart.guide(3),/12-22 02:57/);
  assert.equal(JSON.stringify(rows),before);
  assert.doesNotMatch(view(rows).guide(3),/12-22 02:57/);
});
