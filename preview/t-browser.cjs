/* Smoke tests use synthetic instruments only. Requires Playwright and Chromium. */
const {chromium}=require("playwright");
const assert=require('node:assert/strict');
const base='http://127.0.0.1:8741/';
const step={'15m':900000,'5m':300000,'1H':3600000,'4H':14400000};
function series(frame,scenario,now=Date.now()){
 const delta=step[frame],asOf=Math.floor(now/delta)*delta;
 let seed=238;
 function random(){seed=(seed*16807)%2147483647;return seed/2147483647}
 const rows=Array.from({length:201},(_,i)=>{
   const price=j=>100+1.8*Math.sin(j*.23)+1.3*Math.sin(j*.096)+.8*Math.cos(j*.29);
   let o=price(i),c=price(i+1),h=Math.max(o,c)+.07+.35*random(),l=Math.min(o,c)-.08-.3*random();
   if([134,153,179,199].includes(i)){
     o=102.7;c=101.1;h=104.8;l=101;
   }
   if([144,169,188].includes(i)){o=97;c=98.9;h=99.15;l=95.3}
   return {o,h,l,c,t:asOf+(i-200)*delta,v:10000+random()*60000,closed:i<200};
 });
 rows[198]={...rows[198],o:101,h:102.6,l:100.9,c:102.35};
 rows[200]={...rows[200],o:101.1,h:101.3,l:100.45,c:100.56};
 if(scenario==='wait')rows[199]={...rows[199],o:102.35,c:101.1,h:102.4,l:100.9};
 if(scenario==='retest'){
   rows[198]={...rows[198],o:101,h:101.2,l:98,c:98.4};
   rows[199]={...rows[199],o:98.4,h:100.9,l:95.2,c:100.4};
   rows[200]={...rows[200],o:100.4,h:101,l:99.9,c:100.3};
 }
 if(scenario==='stale')return {rows,step:delta,asOf:asOf-delta,precision:2};
 return {rows,step:delta,asOf,precision:2};
}
(async()=>{
 const b=await chromium.launch({channel:'chrome',headless:true});
 try{
  const p=await b.newPage({viewport:{width:1440,height:900},timezoneId:'Asia/Shanghai',locale:'zh-CN'});
  // Route the whole page locally. Never contact a running private desktop.
  await p.route("**/*",async route=>{
    const url=route.request().url();
    const name=url.slice(base.length);
    if(!url.startsWith(base)||!/^[a-z0-9-]+[.](js|css|html)$/.test(name))return route.abort();
    const path=require('node:path').join(__dirname,'dist',name);
    if(name!=='t.html')return route.fulfill({path});
    const html=require('node:fs').readFileSync(path,'utf8');
    return route.fulfill({contentType:'text/html',body:html.replace('desk-local-token','a'.repeat(48))});
  });
  let fault='',errors=[],requests=0,accounts=0;
  p.on('pageerror',e=>{errors.push(e.message);console.log(e.message,e.stack?.slice(0,300))});
  p.setDefaultTimeout(5000);
  await p.route('**/t-api/**',async route=>{
    requests++;
    const url=new URL(route.request().url());
    assert.equal(route.request().method(),'POST');
    if(url.pathname==='/t-api/positions') {
       accounts++;
       if(fault==='empty')return route.fulfill({json:{items:[],time:Date.now(),excluded:0}});
       if(fault==='account') return route.fulfill({status:503,json:{}});
       const items=['DEMO','ALPHA','BETA','TEST','SAMPLE','GAMMA','MOCK','PAPER','THETA','DELTA','OMEGA','LAB'].map((name,i)=>({
          instId:name+'-USDT-SWAP',mode:'isolated',avg:109.2,mark:100.5,contracts:i+2,pnl:(i-9)*11.22,lever:i%2?5:10}));
       return route.fulfill({json:{items,time:Date.now(),excluded:0}});
    }
    assert.equal(url.pathname,'/t-api/candles');
    if(fault==='transient' && url.searchParams.get('id').startsWith('DEMO-')){
      fault='retry';return route.fulfill({status:503,json:{error:"无法连接 OKX 公共行情"}});
    }
    if(fault==='retry' && url.searchParams.get('id').startsWith('DEMO-'))fault='retried';
    if(fault==='bars')return route.fulfill({status:503,json:{error:"K 线存在缺口"}});
    const f=url.searchParams.get('frame');
    const data=series(f,url.searchParams.get('id').startsWith("DEMO-")?'top':'wait');
    return route.fulfill({json:data});
  });
  await p.goto(base+'t.html');await p.waitForSelector('.plot');await p.waitForSelector('.sync.ok');
  await p.evaluate(()=>{const d=document.querySelector('.readonly');d.textContent='模拟数据';d.style.color='#875015';d.style.background='#fff2db';document.querySelector('footer span').textContent='界面测试样本 · 非真实行情'});
  assert.match(await p.innerText('#signal'),/减仓观察/);
  assert.equal(await p.locator('.stock').count(),9);
  await p.click('[data-filter="all"]');assert.equal(await p.locator('.stock').count(),12);
  await p.click('[data-filter="signal"]');assert.equal(await p.locator('.stock').count(),1);
  await p.click('[data-filter="loss"]');
  for(const [width,height] of [[1440,900],[1250,800],[1024,768],[834,970],[393,850],[320,750]]){
    await p.setViewportSize({width,height});await p.waitForTimeout(130);
    const bad=await p.evaluate(()=>[...document.querySelectorAll('body,main,.panel,.meta,.ticker,#frames,header,.cap,.ohlc,.signalBox,.line,.pairs,.event')].filter(e=>e.scrollWidth>e.clientWidth+2).map(e=>[e.className,e.scrollWidth-e.clientWidth]));
    assert.deepEqual(bad,[]);console.log('PASS · layout',width);

    if(width===393){await p.selectOption('#mobileList','ALPHA-USDT-SWAP');assert.equal(await p.innerText('#name'),'ALPHA');await p.selectOption('#mobileList','DEMO-USDT-SWAP')}
  }
  await p.setViewportSize({width:1440,height:900});
  await p.click('#options');await p.fill('input[name=min]','9');await p.click('#costForm .primary');
  assert.match(await p.innerText('#signal'),/净价差不足/);
  await p.click('#options');await p.fill('input[name=min]','0.20');await p.click('#costForm .primary');
  await p.locator('.event').last().click();assert.match(await p.innerText('#historyHint'),/回看/);
  assert.equal(await p.isDisabled('#record'),true);
  await p.click('#latest');
  await p.click('#record');await p.fill('input[name=price]','102.5');await p.click('#saveEntry');
  assert.match(await p.innerText('#signal'),/等待完整收盘/);
  await p.click('[data-id="ALPHA-USDT-SWAP"]');assert.match(await p.innerText('#record'),/记录已减仓/);
  await p.click('[data-id="DEMO-USDT-SWAP"]');await p.click('[data-frame="5m"]');await p.waitForSelector('.sync.ok');
  assert.match(await p.innerText('#signal'),/待核对/);
  await p.click('#clear');await p.click('#saveEntry');assert.match(await p.innerText('#record'),/记录已减仓/);
  await p.click('[data-frame="4H"]');await p.click('[data-frame="15m"]');await p.waitForSelector('.sync.ok');
  assert.equal(accounts,1);
  fault='transient';await p.click('#reload');
  await p.waitForFunction(()=>document.querySelector('#chart').textContent.includes('重试'));
  assert.equal(await p.locator('.sync.ok').count(),0);
  assert.equal(await p.isDisabled('#record'),true);
  await p.waitForSelector('.sync.ok');assert.equal(fault,'retried');
  fault='bars';await p.click('#reload');await p.waitForSelector('#chart .empty');assert.equal(await p.isDisabled('#record'),true);
  fault='account';await p.click('#reload');await p.waitForSelector('#alert');assert.equal(await p.locator('.stock').count(),0);
  assert.equal(await p.locator('.plot').count(),0);
  assert.match(await p.innerText('#scan'),/未同步/);
  assert.doesNotMatch(await p.innerText('#filters'),/0/);
  fault='empty';await p.click('#reload');await p.waitForFunction(()=>document.getElementById('connection').textContent==='无适用持仓');
  assert.equal(await p.isHidden('#alert'),true);assert.match(await p.innerText('#filters'),/0/);
  fault='';await p.click('#reload');await p.waitForSelector('.sync.ok');
  // Fixed clock and synthetic candles exercise the full manual round trip.
  const t0=Math.floor(Date.now()/step['15m'])*step['15m']+90000;
  let now=t0, scenario='top';
  await p.clock.setFixedTime(new Date(now));
  await p.route('**/t-api/**',async route=>{
    const url=new URL(route.request().url());
    if(url.pathname==='/t-api/positions')return route.fulfill({json:{time:now,items:[
      {instId:'DEMO-USDT-SWAP',mode:'isolated',avg:109.2,mark:100.5,contracts:2,pnl:-10,lever:5}
    ],excluded:0}});
    return route.fulfill({json:series('15m',scenario,now)});
  });
  await p.reload();await p.waitForSelector('.sync.ok');
  assert.equal(await p.isHidden('#toast'),true);
  await p.click('#record');await p.fill('input[name=price]','102.5');await p.click('#saveEntry');
  scenario='retest';
  const advance=async()=>{
    now+=step['15m'];await p.clock.setFixedTime(new Date(now));
    await p.click('#reload');await p.waitForSelector('.sync.ok');
  };
  await advance();
  assert.match(await p.innerText('#signal'),/等待完整收盘/);
  await advance();
  assert.match(await p.innerText('#signal'),/接回观察/);
  assert.match(await p.innerText('#toast'),/接回观察/);
  await p.evaluate(()=>document.getElementById('toast').textContent='');
  await p.click('#reload');await p.waitForSelector('.sync.ok');
  assert.equal(await p.innerText('#toast'),'');
  await p.click('#record');await p.click('#saveEntry');
  assert.match(await p.innerText('#signal'),/支撑有承接/);
  await p.context().setOffline(true);await p.waitForSelector('#chart .empty');
  assert.equal(await p.isDisabled('#record'),true);
  assert.deepEqual(errors,[]);console.log('PASS · synthetic UI, requests',requests);
 }finally{await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
