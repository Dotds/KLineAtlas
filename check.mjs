// Offline model tests for the no-dependency prototype. Run with node check.mjs.
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import vm from 'node:vm';
const html=readFileSync(new URL('./prototype-v0.1.html',import.meta.url),'utf8');
const items={};
const document={
 getElementById(id){
  return items[id]??={value:'',style:{},clientWidth:810,clientHeight:489,
    setAttribute(){},scrollIntoView(){},getBoundingClientRect(){return {left:0}}};
 },addEventListener(type,callback){this[type]=callback},querySelectorAll(){return []}
};
const ctx=vm.createContext({document,window:{scrollTo(){}},innerWidth:1440,clearInterval(){},
 ResizeObserver:class {observe(){}}});
const run=s=>vm.runInContext(s,ctx);
run(html.split('<script>')[1].split('</script>')[0]);
const model=run('make');
for(let a=0;a<9;a++)for(let p=0;p<10;p++){
 const good=model(a,p,0),fail=model(a,p,1),range=model(a,p,2);
 assert.deepEqual(good.rows.slice(0,70),fail.rows.slice(0,70));
 for(const {rows} of [good,fail,range]){
  assert.equal(rows.length,80);
  for(const b of rows){
   assert.ok(b.h>=Math.max(b.o,b.c)&&b.l<=Math.min(b.o,b.c)&&b.l>0);
   assert.equal(b.vol===null,a===2);
  }
 }
 assert.ok(good.rows[66].c>good.rh&&good.rows[72].l<=good.rh&&good.rows[72].c>good.rh);
 assert.ok(fail.rows[72].c<fail.rl);
 assert.ok(range.rows.every(b=>b.c<range.rh));
 run('period='+p+';choose('+a+')');
 assert.doesNotMatch(items.graph.innerHTML,/NaN|undefined|Infinity/);
 assert.doesNotMatch(items.intel.innerHTML,/NaN|undefined|Infinity/);
}
run('period=3;choose(0)');
for(const [n,k] of [[1,0],[38,0],[39,1],[52,1],[53,2],[66,2],[67,3],[72,3],[73,4]]){
 run('seek('+n+')');assert.equal(run('facts().length'),k);
 if(n<67)assert.doesNotMatch(items.graph.innerHTML,/突破确认/);
 if(n<73)assert.doesNotMatch(items.graph.innerHTML,/回踩守住/);
}
run('choose(2);mode=0;desk()');
assert.match(items.intel.innerHTML,/略过量能/);
run('go(1)');assert.equal(items.scanner.innerHTML.match(/data-asset/g).length,9);
run('filter=1;scan()');assert.equal(items.scanner.innerHTML.match(/data-asset/g).length,2);
run('go(2)');assert.match(items.sources.innerHTML,/15 分钟/);
run('choose(0);visible.fill(false);desk()');assert.doesNotMatch(items.graph.innerHTML,/突破确认|回踩守住/);
run('visible.fill(true);desk()');
console.log('PASS · 9 assets × 10 intervals × 3 scenarios, replay boundaries, filters and missing volume');
export {items,run};
