import {test} from 'node:test';
import assert from 'node:assert/strict';
import './demo.js';
import './engine.js';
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
