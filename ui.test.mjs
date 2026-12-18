import {test} from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';

function app(){
  const read=file=>readFileSync(new URL(file,import.meta.url),'utf8'),el={};
  const document={
    documentElement:{style:{setProperty(){}}},addEventListener(k,f){this[k]=f},
    getElementById(id){
      return el[id]??={value:'',dataset:{},style:{},clientWidth:780,clientHeight:425,
        setAttribute(){},querySelector(){return null},classList:{toggle(){}}};
    },querySelectorAll(){return []}
  };
  const ctx=vm.createContext({document,ResizeObserver:class{observe(){}},location:{hostname:'example.invalid'},clearInterval(){}});
  const run=s=>vm.runInContext(s,ctx);
  for(const [,file] of read('index.html').matchAll(/<script src="([^"]+)"/g))run(read(file));
  const click=(dataset,id)=>document.click({target:{closest:()=>({dataset,id})}});
  return {el,run,click,read};
}
test('screen to event, hide future prices, compare failure, toggle layers',()=>{
  const {run,el,click}=app();
  click({page:1});click({filter:'up'});
  assert.match(el.scanner.innerHTML,/data-index="66"/);
  click({review:0,index:66,key:'up',zone:52});
  assert.equal(el.cursor.textContent,'67 / 80');
  assert.equal(run('focus.kind'),'up');
  assert.doesNotMatch(el.graph.innerHTML,/回踩守住/);
  run('seek(73)');assert.equal(run('focus.kind'),'hold');
  click({mode:1});assert.equal(run('focus.kind'),'fail');
  click({},'tags');assert.doesNotMatch(el.graph.innerHTML,/data-event/);
});
test('changing to unconfigured stock clears sample and old events',()=>{
  const {el,click,run}=app();
  click({asset:1});click({feed:'market'});
  assert.equal(run('count'),0);
  assert.match(el.status.textContent,/server.py/);
  assert.doesNotMatch(el.graph.innerHTML,/data-event/);
  click({feed:'demo'});assert.equal(run('count'),80);
  assert.equal(run("custom('<bad>')"),-1);
  assert.equal(run("custom('00700.HK')"),4);
});
test('local file input uses the original time base, rejects bad replacements',async()=>{
  const {el,run,read}=app();
  const upload=async data=>el.file.onchange({target:{files:[{size:data.length,text:async()=>data}]}});
  await upload(read('example.csv'));
  assert.equal(run('feed'),'file');
  assert.equal(run('focus.kind'),'hold');
  assert.match(el.periods.innerHTML,/原始周期/);
  await upload('time,open');
  assert.equal(el.notice.hidden,false);
  assert.equal(run('count'),80);
});
test('late updates from an old stream do not override the new chart',()=>{
  const {run,click}=app();
  run('let cb;AtlasFeed.connect=(s,f,send)=>{cb=send;return ()=>{}}');
  click({feed:'market'});run("cb({state:'stream',note:'test',rows:make(0,3,1)})");
  click({},'prev');assert.equal(run('count'),79);
  run("cb({state:'paused',note:'stale'})");
  assert.equal(run('count'),79);
  click({feed:'demo'});run("cb({state:'paused',note:'stale'})");
  assert.equal(run('count'),80);
});
