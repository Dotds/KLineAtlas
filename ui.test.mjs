import {test} from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';

function app(){
  const read=file=>readFileSync(new URL(file,import.meta.url),'utf8'),el={};
  const document={
    documentElement:{classList:{toggle(name,on){this[name]=on}}},addEventListener(k,f){this[k]=f},
    getElementById(id){
      return el[id]??={value:'',dataset:{},style:{},clientWidth:780,clientHeight:425,
        setAttribute(){},querySelector(){return null},classList:{toggle(){}}};
    },querySelectorAll(){return []}
  };
  const ctx=vm.createContext({document,AbortController,setTimeout,clearTimeout,setInterval(){},ResizeObserver:class{observe(){}},location:{hostname:'example.invalid'},clearInterval(){}});
  const run=s=>vm.runInContext(s,ctx);
  for(const [,file] of read('index.html').matchAll(/<script src="([^"]+)"/g)){
    if(file==='./app.js'){
      run(read('demo.js')); // Synthetic fixtures are restricted to tests.
      run(`const make=AtlasDemo.make;
        let quoteSink,chartSink;
        AtlasMarket.subscribe=AtlasMarket.poll=AtlasFeed.connect=()=>()=>{};
        AtlasPerps.subscribe=(s,send)=>{quoteSink=send;return ()=>{}};
        AtlasPerps.connect=(s,f,send)=>{chartSink=send;return ()=>{}};
        const fixture=()=>chartSink({state:'stream',lag:70,note:'test',rows:make(0,3,0)})`);
    }
    run(read(file));
  }
  const click=(dataset,id)=>document.click({target:{closest:()=>({dataset,id})}});
  return {el,run,click,read};
}
test('screen to event, hide future prices, compare failure, toggle layers',()=>{
  const {run,el,click}=app();
  run('fixture()');click({page:1});click({filter:'up'});
  assert.match(el.scanner.innerHTML,/data-index="66"/);
  click({review:0,index:66,key:'up',zone:52});
  assert.equal(el.cursor.textContent,'67 / 80');
  assert.equal(run('focus.kind'),'up');
  assert.doesNotMatch(el.graph.innerHTML,/回踩守住/);
  run('seek(73)');assert.equal(run('focus.kind'),'hold');
  run('rows=make(0,3,1);seek(73)');assert.equal(run('focus.kind'),'fail');
  click({},'tags');assert.doesNotMatch(el.graph.innerHTML,/data-event/);
});
test('changing to unconfigured stock clears sample and old events',()=>{
  const {el,click,run}=app();
  run("stockSource='broker';pick(1,'market')");
  assert.equal(run('count'),0);
  assert.match(el.status.textContent,/server.py/);
  assert.doesNotMatch(el.graph.innerHTML,/data-event/);
  click({asset:9});run('fixture()');assert.equal(run('count'),80);
  assert.equal(run("custom('<bad>')"),-1);
  assert.equal(run("custom('00700.HK')"),1);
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
  run('let cb;P.connect=(s,f,send)=>{cb=send;return ()=>{}}');
  click({feed:'market'});run("cb({state:'stream',note:'test',rows:make(0,3,1)})");
  click({},'prev');assert.equal(run('count'),79);
  run("cb({state:'paused',note:'stale'})");
  assert.equal(run('count'),79);
  click({asset:1});run("cb({state:'paused',note:'stale'})");
  assert.equal(run('count'),0);
});
test('six real-market panels expand to the selected instrument',()=>{
  const {run,click,el}=app();
  run("fixture();P.connect=(s,f,send)=>{send({state:'stream',note:'test',rows:make(0,3,0)});return ()=>{}}");
  click({page:3});click({layout:6});
  assert.equal(run('panelCache.size'),6);
  assert.match(el.plot5.innerHTML,/<svg/);
  click({focus:'2'});
  assert.equal(run('code()'),'XAUUSDT.P');
  assert.equal(run('page'),0);
  assert.equal(run('panelCache.size'),0);
});
test('entering replay clears live depth and suspends crossing alerts',()=>{
  const {run,el,click}=app();
  run('fixture()');
  run("book={bids:[[199,2]],asks:[[201,1]],t:Date.now()};bookTime=book.t;targets[code()]=200;processQuote(code(),{t:Date.now(),price:199})");
  click({pane:'book'});
  assert.match(el.tape.innerHTML,/价差/);
  click({},'prev');
  assert.doesNotMatch(el.tape.innerHTML,/价差/);
  run("processQuote(code(),{t:Date.now(),price:201})");
  assert.equal(run('alerts.length'),0);assert.equal(run('targets[code()]'),200);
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
  run("let starts=0;P.connect=(s,f,send)=>{starts++;send({state:'stream',note:'test',rows:make(0,3,0)});return ()=>{}};panels=[start,start,start+1,start+1];panelPeriod=3");
  click({asset:run('start')});click({page:3});
  assert.equal(run('starts'),2);
  for(let j=0;j<4;j++)assert.match(el['plot'+j].innerHTML,/<svg/);
});

test('first load subscribes to all 25 perpetuals with no simulated prices or demo entry',()=>{
  const {run,el,read}=app();
  assert.equal(run('feed'),'market');assert.equal(run('code()'),'BTCUSDT.P');
  assert.equal(run('count'),0);assert.match(el.status.textContent,/BTCUSDT/);
  assert.doesNotMatch(el.graph.innerHTML,/<svg/);
  assert.doesNotMatch(read('index.html')+read('app.js')+read('terminal.js'),/AtlasDemo|demo\.js|示例行情|返回示例|对比后续走势/);
  el.market.value=6;run('renderList()');assert.equal(el.num.textContent,25);
  for(const s of run('P.keys'))assert.ok(el.list.innerHTML.includes(s.slice(0,-2)));
  assert.equal(run("custom('BTCUSDT')"),run('start'));
  assert.equal(run("custom('NVDA.US')"),run('symbols.indexOf("NVDAUSDT.P")'));
  assert.equal(run("symbols[custom('NVDAUSDT')]"),'NVDAUSDT.P');
  assert.equal(run("priceFor('MONUSDT.P',.001256)"),'0.001256');
});
test('mark cannot change the trade price and old spot targets stay isolated',()=>{
  const {run,el,click}=app();
  run("fixture();const now=Date.now();targets.BTCUSDT=10;quoteSink({kind:'quote',s:code(),value:{price:9,t:now,prev:10}});quoteSink({kind:'quote',s:code(),value:{price:11,t:now,prev:10}});quoteSink({kind:'mark',s:code(),value:{price:13,index:14,t:now,rate:.0001}});showQuotes()");
  assert.equal(run('alerts.length'),0);
  assert.match(el.contractStats.innerHTML,/13\.00/);assert.match(el.price.innerHTML,/11\.00/);
  click({pane:'book'});assert.match(el.tape.innerHTML,/聚合成交/);
  click({asset:0});assert.equal(run('code()'),'600519.SH');assert.equal(el.contractStats.hidden,true);
  assert.doesNotMatch(el.price.innerHTML,/11\.00/);assert.doesNotMatch(el.tape.innerHTML,/聚合成交/);
});
test('clearing custom symbols preserves built-in perpetuals and a failed connection stays empty',()=>{
  const {run,click,el}=app();
  run("custom('600066.SH');chartSink({state:'paused',note:'offline'})");
  assert.equal(run('count'),0);assert.doesNotMatch(el.graph.innerHTML,/<svg/);
  click({},'clear');
  assert.equal(run("symbols.length"),29);assert.equal(run("symbols.includes('CRCLUSDT.P')"),true);
});

test('new trades update the perpetual price and late tickers cannot roll it back',()=>{
  const {el,run}=app();
  run("const t=Date.now();quoteSink({kind:'trade',s:code(),value:{price:111.1,t,seq:10}});quoteSink({kind:'quote',s:code(),value:{price:109,prev:100,t:t-900}});showQuotes()");
  assert.match(el.price.innerHTML,/111\.10/);
  assert.match(el.price.innerHTML,/11\.10%/);
  assert.equal(run("priceFor('MONUSDT.P',.00854)"),'0.008540');
});
test('replacing an unclosed candle reuses analysis until the actual close',()=>{
  const {run}=app();
  run("const data=make(0,3,0);data.at(-1).closed=false;const prev=analyseBars(data,code());const update=closed=>analyseBars([...data.slice(0,-1),{...data.at(-1),closed}],code())");
  assert.equal(run('prev===update(false)'),true);
  assert.equal(run('prev===update(true)'),false);
  assert.equal(run("prev===analyseBars(data,'MONUSDT.P')"),false);
});
test('focus mode, density, intraday duration and cursor survive updates',()=>{
  const {run,el,click}=app();
  run('fixture()');
  assert.match(el.indicator.innerHTML,/MA5.*MA10.*MA20/);
  const start=run('chart.start');
  click({},'in');assert.ok(run('chart.start')>start);
  click({},'out');assert.equal(run('chart.start'),start);
  click({},'expand');assert.equal(el.expandText.textContent,'退出大图');
  run("document.keydown({key:'Escape'})");assert.equal(run('expanded'),false);
  click({period:0});assert.equal(el.pulse.hidden,true);
  run('fixture()');assert.match(el.indicator.innerHTML,/近6小时.*均价/);
  click({},'in');assert.match(el.indicator.innerHTML,/近3小时/);
  run('pointerOffset=chart.x(chart.start);showGuide()');
  const old=el.ohlc.innerHTML;
  run('fixture()');assert.equal(el.ohlc.innerHTML,old);
  run('clearPoint()');assert.notEqual(el.ohlc.innerHTML,old);
  click({layer:3});assert.doesNotMatch(el.indicator.innerHTML,/均价/);
  click({},'tags');assert.equal(el.pulse.hidden,true);
  click({},'tags');assert.equal(el.pulse.hidden,false);
});
test('provisional labels update, pause visibly and reset with a new symbol',()=>{
  const {run,el,click}=app();
  run(`const push=(s,state='stream')=>{
    const r=make(0,3,s).slice(0,73);
    r[72].closed=false;chartSink({state,rows:r,lag:45,note:'test'});
  };push(0)`);
  assert.match(el.pulse.innerHTML,/盘中观察.*回踩反弹/);
  run('push(1)');assert.match(el.liveInsight.innerHTML,/突破承压/);
  assert.equal(run('result.events.some(e=>e.i===72)'),false);
  run("push(1,'paused')");assert.match(el.pulse.innerHTML,/图表暂停/);
  click({asset:9});assert.equal(el.pulse.hidden,true);
  assert.equal(run('study'),null);
});
test('color reversal toggles the chart and quote palette together',()=>{
  const {run,click}=app();
  const reversed=()=>run("document.documentElement.classList['green-up']");
  assert.equal(reversed(),false);
  click({},'color');assert.equal(reversed(),true);
  click({},'color');assert.equal(reversed(),false);
});
test('only A/H shares go into the stock poller and all supported aliases open the contract',async()=>{
  const {run,click,el}=app();
  run(`let stocksRequested=[],pendingStock,contractsRequested=[];
    stopQuotes();M.quotes=async group=>{stocksRequested.push(...group);return {}};
    M.poll=(fn,ms)=>{if(ms===20000)pendingStock=fn();return ()=>{}};
    M.subscribe=AtlasFeed.connect=AtlasFeed.gold=()=>{throw Error('unexpected venue')};
    P.connect=s=>{contractsRequested.push(s);return ()=>{}};watchQuotes()`);
  await run('pendingStock');
  assert.deepEqual([...run('stocksRequested')],['600519.SH','700.HK','300750.SZ','9988.HK']);
  for(const [alias,key] of [['NVDA.US','NVDA'],['AAPL','AAPL'],['XAU/USD','XAU'],['ETH/USDT','ETH'],['SOLUSDT','SOL'],['BTC','BTC']]){
    run("$('ticker')").value=alias;click({},'add');
    assert.equal(run('code()'),key+'USDT.P');
    assert.equal(run('contractsRequested.at(-1)'),key+'USDT.P');
    assert.equal(run('allowed(code(),"1m")'),true);
  }
  run("$('ticker')").value='BTC.US';click({},'add');assert.match(el.notice.textContent,/目录/);
  assert.equal(run('code()'),'BTCUSDT.P');
});
test('a new trade paints before a chart tick, summary and snapshot cannot roll it back',async()=>{
  const {run,el}=app();
  run(`const now=Date.now();quoteSink({kind:'trade',s:code(),value:{price:120,t:now,seq:1}});
    quoteSink({kind:'quote',s:code(),value:{price:110,t:now+5,prev:100}});
    quoteSink({kind:'quote',s:code(),value:{price:102,t:now+9,prev:100,snapshot:true}})`);
  await new Promise(done=>setTimeout(done,130));
  assert.match(el.price.innerHTML,/120\.00/);assert.match(el.liveMeta.textContent,/聚合成交/);
  run("quoteSink({kind:'marketLost'});showQuotes()");
  assert.match(el.price.innerHTML,/上次价/);assert.match(el.liveMeta.textContent,/中断/);
  run("targets[code()]=112;quoteSink({kind:'trade',s:code(),value:{price:100,t:Date.now(),seq:3}});showQuotes()");
  assert.equal(run('alerts.length'),0);assert.doesNotMatch(el.price.innerHTML,/上次价/);
});
test('directory additions subscribe and clear, restored spot/stock aliases never create spot subscriptions',async()=>{
  const {run,click,el}=app();
  await run(`globalThis.fetch=async()=>({ok:true,json:async()=>({symbols:['BTC','LINK','NFLX'].map(base=>({
    baseAsset:base,pair:base+'USDT',symbol:base+'USDT',quoteAsset:'USDT',status:'TRADING',
    underlyingType:base==='NFLX'?'EQUITY':'COIN',contractType:base==='NFLX'?'TRADIFI_PERPETUAL':'PERPETUAL',
    filters:[{filterType:'PRICE_FILTER',tickSize:'.005'}]
  }))})});pending=['LINKUSDT'];loadDirectory()`);
  assert.equal(run('symbols.at(-1)'),'LINKUSDT.P');
  run("$('ticker')").value='NFLX.US';click({},'add');
  assert.equal(run('code()'),'NFLXUSDT.P');
  assert.match(run('P.topics(code())[0]'),/nflxusdt@aggTrade/);
  assert.equal(run('priceFor(code(),1.025)'),'1.025');
  click({},'clear');assert.equal(run("P.has('NFLXUSDT.P')"),false);
  assert.equal(run('code()'),'BTCUSDT.P');
});
test('Shanghai and Shenzhen shortcuts select mainland stocks without contacting Binance for those tickers',()=>{
  const {run,el,click}=app();
  for(const [s,key] of [['600519','600519.SH'],['sh603728','603728.SH'],['000001','000001.SZ'],['sz300750','300750.SZ']]){
    el.search.value=s;run('renderList()');
    assert.ok(el.list.innerHTML.includes(s.replace(/^(sh|sz)/,'')));
    run("$('ticker')").value=s;click({},'add');
    assert.equal(run('code()'),key);assert.equal(run('streamed(code())'),false);
    assert.equal(run('allowed(code(),"1m")'),true);
  }
  assert.equal(run("custom('999999')"),-1);
  assert.equal(run("custom('600519<script>')"),-1);
});
