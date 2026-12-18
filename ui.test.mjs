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
  const ctx=vm.createContext({document,AbortController,setTimeout,clearTimeout,setInterval(){},ResizeObserver:class{observe(){}},location:{hostname:'example.invalid'},clearInterval(){}});
  const run=s=>vm.runInContext(s,ctx);
  for(const [,file] of read('index.html').matchAll(/<script src="([^"]+)"/g))run(read(file));
  const click=(dataset,id)=>document.click({target:{closest:()=>({dataset,id})}});
  run('M.subscribe=()=>()=>{};M.poll=()=>()=>{}');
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
  run("stockSource='broker';pick(1,'market')");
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

test('six demo panels expand to the selected symbol and follow replay',()=>{
  const {run,click,el}=app();
  run('seek(66)');click({page:3});click({layout:6});
  assert.equal(run('panelCache.size'),6);
  assert.equal(run('panelCache.get(3).bars.length'),66);
  assert.match(el.plot5.innerHTML,/<svg/);
  click({focus:'2'});
  assert.equal(run('code()'),'600519.SH');
  assert.equal(run('page'),0);
  assert.equal(run('count'),66);
  assert.equal(run('panelCache.size'),0);
});
test('entering replay clears live depth and suspends crossing alerts',()=>{
  const {run,el,click}=app();
  run("AtlasFeed.connect=(s,f,send)=>{send({state:'stream',note:'test',rows:make(0,3,0)});return ()=>{}}");
  click({feed:'market'});
  run("book={bids:[[199,2]],asks:[[201,1]],t:Date.now()};bookTime=book.t;targets.BTCUSDT=200;processQuote(code(),{t:Date.now(),price:199})");
  click({pane:'book'});
  assert.match(el.tape.innerHTML,/价差/);
  click({},'prev');
  assert.doesNotMatch(el.tape.innerHTML,/价差/);
  run("processQuote('BTCUSDT',{t:Date.now(),price:201})");
  assert.equal(run('alerts.length'),0);assert.equal(run('targets.BTCUSDT'),200);
  assert.equal(run("connection"),'frozen');
});
test('fresh crossed quotes fire once, no alerts across an outage',()=>{
  const {run,click}=app();
  run('AtlasFeed.connect=()=>()=>{}');click({feed:'market'});
  run("targets.BTCUSDT=10;const tick=n=>processQuote('BTCUSDT',n&&{t:Date.now(),price:n,source:'test'});tick(9);tick(null);tick(11)");
  assert.equal(run('alerts.length'),0);
  run('tick(9);tick(11);clearTimeout(bellTimer)');
  assert.equal(run('alerts.length'),1);assert.equal(run('alerts[0].title'),'下穿目标价');
  assert.equal(run('targets.BTCUSDT'),undefined);
});
test('web snapshots survive an unavailable history, without a synthetic chart',()=>{
  const {el,run,click}=app();
  run('let emit;M.poll=(fn,delay,f)=>{if(delay===60000)emit=f;return ()=>{}}');
  click({provider:'web'});
  run("processQuote(code(),{t:Date.now(),price:100,source:'test'});emit(null,new Error('501'))");
  assert.match(el.price.innerHTML,/100\.00/);assert.match(el.status.textContent,/501/);
  assert.equal(run('count'),0);assert.doesNotMatch(el.graph.innerHTML,/<svg/);
  click({provider:'ths'});
  assert.match(el.notice.textContent,/server.py/);
  assert.equal(run('stockSource'),'web');
});
test('duplicate multi-chart symbols and main chart share a single stream',()=>{
  const {run,click,el}=app();
  run("let starts=0;AtlasFeed.connect=(s,f,send)=>{starts++;send({state:'stream',note:'test',rows:make(0,3,0)});return ()=>{}};panels=[0,0,8,8];panelPeriod=3");
  click({feed:'market'});click({page:3});
  assert.equal(run('starts'),2);
  for(let j=0;j<4;j++)assert.match(el['plot'+j].innerHTML,/<svg/);
});
