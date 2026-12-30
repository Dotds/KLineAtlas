'use strict';
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const { chromium } = require('playwright');
process.chdir(__dirname);

async function test(){
  const {createApp}=await import('./app/service.mjs');
  const {stateStore,enqueue}=await import('./app/state.mjs');
  const {checkRules}=await import('./app/legacy.mjs');
  const folder=fs.mkdtempSync(path.join(__dirname,'.browser-test-'));
  const access=randomBytes(32).toString('hex'),store=stateStore(folder);
  const instId='BTC-USDT-SWAP';
  const positions=async()=>({time:Date.now(),excluded:0,items:[{
    instId,mode:'isolated',lever:2,avg:104,mark:100,contracts:1,pnl:-4,
  }]});
  const bars=async(id,frame)=>{
    assert.equal(id,instId);
    const step={'5m':300000,'15m':900000,'1H':3600000,'4H':14400000}[frame];
    const fetched=Date.now(),asOf=Math.floor(fetched/step)*step;
    const rows=Array.from({length:160},(_,i)=>({t:asOf-(160-i)*step,o:101,h:106,l:94,c:102,v:10,closed:true}));
    Object.assign(rows.at(-1),{o:102,h:106,l:99,c:100});
    return {id,frame,asOf,step,fetched,rows,precision:2};
  };
  const server=createApp({store,access,positions,bars,mailReady:()=>false});
  let browser,page;
  const errors=[];
  try{
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    const root='http://127.0.0.1:'+server.address().port;
    browser=await chromium.launch({headless:true,channel:'chrome',args:[
      '--disable-background-networking','--disable-component-update','--disable-sync',
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1','--no-proxy-server',
    ]});
    const context=await browser.newContext({viewport:{width:1600,height:1024},serviceWorkers:'block',timezoneId:'Asia/Shanghai'});
    await context.route('**/*',route=>route.request().url().startsWith(root+'/')?route.continue():route.abort('blockedbyclient'));
    await context.routeWebSocket('**/*',ws=>ws.close());
    page=await context.newPage();
    page.setDefaultTimeout(4500);
    page.on('pageerror',e=>{errors.push(e.message);console.error('pageerror',e.message)});
    page.on('response',r=>{if(r.status()>=400 && r.url().includes('/vm/')) console.log('HTTP',r.status(),r.url().split('/vm/')[1])});
    const text=(id,str)=>page.locator(id).filter({hasText:str}).first().waitFor();
    const button=name=>page.getByRole('button',{name,exact:true});
    await page.goto(root+'/t.html');
    await page.waitForURL('**/login.html?*');
    await page.fill('#login input','incorrect');
    await page.click('#login button');
    await text('#error','访问码');
    await page.fill('#login input',access);
    await page.click('#login button');
    await page.waitForURL(root+'/t.html');
    await text('#name','BTC');
    await text('#signal','减仓观察');
    console.log('PASS login, wrong-code rejection, T and synthetic sell signal');
    await page.click('#options');
    await page.fill('#costForm input[name=min]','0.32');
    await page.click('#costForm .primary');
    await page.locator('#settings').waitFor({state:'hidden'});
    assert.equal(store.read().settings.min,0.32);
    await page.click('#record');
    await page.fill('#recordForm input[name=price]','101.5');
    await page.click('#saveEntry');
    await text('#recordHint','101.5');
    await page.reload();
    await text('#recordHint','101.5');
    await text('#signal','等待接回');
    assert.equal(stateStore(folder).read().records[instId].price,101.5);
    console.log('PASS settings, record and reload');
    await page.click('#record');
    await page.click('#saveEntry');
    await text('#record','记录已减仓');
    assert.equal(store.read().records[instId],undefined);
    await page.click('#deliveryLink');
    await text('#delivery','邮件待配置');
    await text('#events','暂无通知');
    await page.click('#refresh');
    await text('#channels','启用规则 0 条');
    console.log('PASS finish and mail dashboard');
    await page.click('a[href="/"]');
    await page.locator('#nav button').filter({hasText:'提醒'}).first().click();
    const add=async(mode,i)=>{
      await page.selectOption('#instrument','BTCUSDT');
      await page.selectOption('#mode',mode);
      if(mode==='up_price')await page.fill('#target','100');
      await button('保存提醒').click();
      await page.locator('#rules .cell').nth(i).waitFor();
      assert.equal(store.read().rules[i].mode,mode);
    };
    await add('up_price',0);
    await add('up',1);
    await add('confluence',2);
    console.log('PASS create price, technical, confluence rules');
    const first=page.locator('#rules .cell').first();
    await first.getByText('暂停').click();
    await first.getByText('恢复').waitFor();
    assert.equal(store.read().rules[0].enabled,false);
    await first.getByText('恢复').click();
    await first.getByText('暂停').waitFor();
    const only=[store.read().rules[0]];
    const quote=(p,now,prior)=>checkRules(only,prior,{now,fetchImpl:async()=>Response.json([{price:p,time:now}])});
    const now=Date.now();
    const prev=await quote(99,now-12000,{});
    const next=await quote(101,now,prev.prior);
    assert.equal(next.events.length,1);
    store.modify(s=>enqueue(s,next.events[0]));
    await button('刷新提醒').click();
    await text('#mail','最新成交价');
    await button('标已读').click();
    await text('#mail','已读');
    assert.equal(store.read().messages[0].read,true);
    await first.getByText('删除').click();
    await page.locator('#rules .cell').nth(2).waitFor({state:'detached'});
    assert.equal(store.read().rules.length,2);
    await page.getByText('查看邮件状态').click();
    await text('#delivery','待发 1');
    await text('#events','排队中');
    await text('#channels','启用规则 2 条');
    await page.click('#logout');
    await page.waitForURL('**/login.html?*');
    assert.deepEqual(errors,[]);
    console.log('PASS pause, resume, synthetic inbox, mark read, delete, queue, logout');
  }catch(e){
    if(page)console.error(page.url(),(await page.locator('body').innerText({timeout:1000}).catch(()=>'' )).slice(-1300));
    throw e;
  }finally{
    if(browser)await browser.close();
    server.closeAllConnections();
    await new Promise(resolve=>server.close(resolve));
    const file=path.join(folder,'state.json');
    if(fs.existsSync(file))fs.unlinkSync(file);
    fs.rmdirSync(folder);
  }
}
test().catch(e=>{console.error(e);process.exitCode=1});
