import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,statSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {once} from 'node:events';
import {request} from 'node:http';
import {createApp} from './service.mjs';
import {frames,observe,makeMonitor} from './monitor.mjs';
import {initial,stateStore,enqueue,sender,publicStatus} from './state.mjs';

const id='TEST-USDT-SWAP', frame='5m', step=frames[frame], start=Date.UTC(2026,0,1);
const event={key:'fixture',title:'测试',body:'仅限本地',at:start};

function fixture(t){
  const dir=mkdtempSync(join(tmpdir(),'atlas-test-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  return {dir,store:stateStore(dir)};
}
function candles(now,period=frame){
  const step=frames[period],asOf=Math.floor(now/step)*step;
  const rows=Array.from({length:80},(_,i)=>({
    t:asOf-(80-i)*step,o:100,h:102,l:98,c:100,v:100,closed:true
  }));
  Object.assign(rows.at(-1),{o:101,h:102.3,l:99.4,c:99.8});
  return {rows,asOf,step,precision:2,fetched:now};
}

test('本机 API 拒绝无效凭据与跨站请求，保存参数并防止旧版本覆盖',async t=>{
  const {store,dir}=fixture(t),access='a'.repeat(64);
  let calls=0;
  const app=createApp({store,access,positions:async()=>{
    calls++;
    return {time:Date.now(),items:[{instId:id}],excluded:0};
  },bars:async()=>candles(Date.now())});
  app.listen(0,'127.0.0.1');
  await once(app,'listening');
  t.after(()=>new Promise(resolve=>app.close(resolve)));
  const port=app.address().port;
  function post(action,status,body={},overrides={}){
    const headers={'Content-Type':'application/json',Origin:'http://127.0.0.1:'+port,
      'X-Atlas':access,...overrides};
    return new Promise((resolve,reject)=>{
      const req=request({host:'127.0.0.1',port,method:'POST',agent:false,
        path:'/vm/'+action,headers},async res=>{
        try{
          let text='';
          res.setEncoding('utf8');
          for await(const part of res)text+=part;
          assert.equal(res.statusCode,status,text);
          assert.equal(res.headers['cache-control'],'no-store');
          assert.ok(!text.includes(access));
          resolve(JSON.parse(text));
        }catch(e){reject(e)}
      });
      req.on('error',reject);
      req.end(JSON.stringify(body));
    });
  }
  await post('portfolio',401,{}, {'X-Atlas':''});
  await post('portfolio',401,{}, {'X-Atlas':'b'.repeat(64)});
  await post('portfolio',403,{}, {Origin:'https://invalid.example'});
  await post('portfolio',403,{}, {Host:'invalid.example'});
  await post('portfolio',403,{}, {'Sec-Fetch-Site':'cross-site'});
  assert.equal(calls,0);
  const rev=(await post('portfolio',200)).settingsRev;
  const settings={fee:0.06,slip:0.04,min:0.3};
  await post('settings',400,{rev,...settings,min:-1});
  await post('settings',400,{rev,...settings,fee:'0.06'});
  assert.deepEqual(await post('settings',200,{rev,...settings}),{rev:rev+1});
  await post('settings',409,{rev,...settings,min:1});
  assert.deepEqual((await post('portfolio',200)).settings,settings);
  assert.deepEqual(stateStore(dir).read().settings,settings);
  assert.equal(statSync(join(dir,'state.json')).mode&0o777,0o600);
});

test('首次建立基线，连续收盘只发一次，重启保留基线与队列',t=>{
  const {store,dir}=fixture(t);
  const tick=(s,i)=>{
    const now=start+i*step+3000;
    observe(s,id,frame,candles(now),now);
  };
  store.modify(s=>tick(s,0));
  assert.equal(store.read().outbox.length,0);
  store.modify(s=>tick(s,1));
  const reopened=stateStore(dir);
  reopened.modify(s=>tick(s,1));
  assert.deepEqual(reopened.read().outbox.map(m=>m.key),[id+'/5m/sell/'+(start+step)]);
  reopened.modify(s=>tick(s,3));
  assert.equal(reopened.read().outbox.length,1);
  assert.equal(reopened.read().tPrior[id+'/5m'].asOf,start+3*step);
  assert.throws(()=>observe(reopened.read(),id,frame,candles(start),start+step));
});

test('账户断线 3 分钟提示一次，恢复只建基线，空仓清理历史',async t=>{
  const {store}=fixture(t);
  let now=start+3000,offline=false,items=[{instId:id}];
  const {checkT}=makeMonitor(store,{clock:()=>now,
    positions:async()=>({time:offline?now-61000:now,items:offline?[]:items}),
    bars:async(_,period)=>candles(now,period)});
  await checkT();
  assert.equal(Object.keys(store.read().tPrior).length,4);
  offline=true;
  now+=step;
  await checkT();
  now+=179999;
  await checkT();
  assert.equal(store.read().outbox.length,0);
  assert.equal(Object.keys(store.read().tPrior).length,4);
  now++;
  await checkT();
  await checkT();
  assert.equal(store.read().outbox.length,1);
  offline=false;
  now=start+2*step+3000;
  await checkT();
  assert.deepEqual(store.read().outbox.map(m=>m.key.split('/')[0]),['fault','restored']);
  items=[];
  await checkT();
  assert.deepEqual(store.read().tPrior,{});
});

test('第 16 根仍有效，第 17 根失效，同一记录仅通知一次',()=>{
  const s=initial();
  s.records[id]={at:start,step,frame,price:101,low:98,high:102};
  for(const i of [16,17,18]){
    const now=start+i*step+3000;
    observe(s,id,frame,candles(now),now);
    assert.equal(s.outbox.length,i===16?0:1);
  }
  assert.equal(s.outbox[0].key,'expire/'+id+'/5m/'+start);
  assert.match(s.outbox[0].title,/过期/);
});

test('暂时性失败按时重试，成功后重启也不重复入队',async t=>{
  const {store,dir}=fixture(t);
  let now=start,count=0;
  assert.equal(store.modify(s=>enqueue(s,event)),true);
  assert.equal(store.modify(s=>enqueue(s,event)),false);
  const flush=sender(store,async()=>++count===1?
    {ok:false,code:'TEMPORARY',retry:true}:{ok:true},()=>now);
  await Promise.all([flush(),flush()]);
  now+=29999;
  await flush();
  assert.equal(count,1);
  now++;
  await flush();
  assert.equal(count,2);
  const reopened=stateStore(dir);
  assert.equal(reopened.modify(s=>enqueue(s,event)),false);
  assert.equal(reopened.read().outbox.length,0);
  assert.equal(publicStatus(reopened.read()).recent[0].status,'sent');
});

test('投递中断与进程退出都保留不确定状态，禁止自动重发',async t=>{
  const {dir,store}=fixture(t);
  store.modify(s=>enqueue(s,event));
  let calls=0;
  const deliver=async()=>{calls++;throw Error('connection lost')};
  await sender(store,deliver,()=>start)();
  assert.equal(store.read().outbox[0].status,'uncertain');
  store.modify(s=>{
    enqueue(s,{...event,key:'interrupted'});
    s.outbox[1].status='sending';
  });
  const reopened=stateStore(dir);
  await sender(reopened,deliver,()=>start+86400000)();
  assert.equal(calls,1);
  assert.equal(publicStatus(reopened.read()).failed,2);
  assert.ok(reopened.read().outbox.every(m=>m.status==='uncertain'));
});
