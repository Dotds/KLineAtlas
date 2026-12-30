import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import './web/t-engine.js';

export const initial=()=>({version:1,settings:{...TEngine.defaults},settingsRev:1,records:{},tPrior:{},
  rules:[],ruleRev:1,prior:{},messages:[],outbox:[],recent:[],lastSent:0,mailError:null,
  monitor:{okx:null,desk:null},health:{},paused:false});
export function initialize(dir){
  fs.mkdirSync(dir,{recursive:true,mode:0o700});
  const stat=fs.lstatSync(dir);
  if(!stat.isDirectory()||stat.uid!==process.getuid()||(stat.mode&0o077))throw Error('unsafe directory');
}
export function stateStore(dir){
  initialize(dir);
  const file=path.join(dir,'state.json');
  let state=initial();
  if(fs.existsSync(file)){
    const s=fs.lstatSync(file);
    if(!s.isFile()||s.uid!==process.getuid()||(s.mode&0o077)||s.nlink!==1)throw Error('unsafe file');
    state=JSON.parse(fs.readFileSync(file,'utf8'));
    if(state.version!==1||!Array.isArray(state.outbox))throw Error('invalid state');
  }
  // A sole writer updates baselines and queue in a single replacement.
  function modify(fn){
    const next=structuredClone(state);
    const result=fn(next);
    if(result?.then) throw Error('synchronous transactions only');
    const tmp=path.join(dir,'.new-'+randomUUID());
    const fd=fs.openSync(tmp,'wx',0o600);
    try{fs.writeFileSync(fd,JSON.stringify(next));fs.fsyncSync(fd)}finally{fs.closeSync(fd)}
    fs.renameSync(tmp,file);state=next;
    const parent=fs.openSync(dir,'r');
    try{fs.fsyncSync(parent)}finally{fs.closeSync(parent)}
    return result;
  }
  // If interrupted after SMTP may have accepted the DATA, don't send blindly.
  if(state.outbox.some(m=>m.status==='sending'))modify(s=>{
    for(const item of s.outbox)if(item.status==='sending'){
      item.status='uncertain';item.error='UNKNOWN';s.mailError='UNKNOWN';
    }
  });
  return {read:()=>state,modify};
}
export function enqueue(s,event){
  const {key,title,body,at}=event;
  if(!(typeof key==='string'&&key.length>0&&key.length<512&&typeof title==='string'&&!/[\r\n]/.test(title)&&
    typeof body==='string'&&Number.isSafeInteger(at)))throw Error('invalid event');
  if(s.recent.some(m=>m.key===key)||s.outbox.some(m=>m.key===key))return false;
  s.outbox.push({key,title,body,at,attempts:0,due:at,status:'queued'});
  s.recent.unshift({key,title,at,status:'queued'});s.recent=s.recent.slice(0,1000);
  if(event.message){s.messages.unshift(event.message);s.messages=s.messages.slice(0,300)}
  return true;
}
export function publicStatus(s){
  return {paused:s.paused,monitor:s.monitor,lastSent:s.lastSent,mailError:s.mailError,
    waiting:s.outbox.filter(m=>['queued','sending'].includes(m.status)).length,
    failed:s.outbox.filter(m=>['uncertain','blocked'].includes(m.status)).length,
    recent:s.recent.slice(0,40).map(({at,title,key,status})=>({at,title,status:s.outbox.find(m=>m.key===key)?.status||status})),
    rules:s.rules.length,enabled:s.rules.filter(a=>a.enabled).length};
}
export function sender(store,deliver,clock=Date.now){
  let busy=false;
  return async function flush(){
    if(busy||store.read().paused)return;
    busy=true;
    try{
      for(let i=0;i<10;i++){
        if(store.read().paused)break;
        const next=store.read().outbox.find(m=>m.status==='queued'&&m.due<=clock());
        if(!next)break;
        const {key,title,body,at}=next;
        store.modify(s=>{const m=s.outbox.find(x=>x.key===key);m.attempts++;m.status='sending'});
        let r;
        try{r=await deliver({key,title,body,at})}catch{r={ok:false,code:'UNKNOWN',retry:false}}
        store.modify(s=>{
          const index=s.outbox.findIndex(x=>x.key===key),m=s.outbox[index];
          if(r?.ok===true){
            s.lastSent=clock();s.mailError=null;
            const recent=s.recent.find(x=>x.key===key);
            if(recent)recent.status='sent';
            s.outbox.splice(index,1);
          }else{
            const code=['CONFIG','INPUT','AUTH','TLS','REJECTED','TEMPORARY','UNKNOWN'].includes(r?.code)?r.code:'UNKNOWN';
            s.mailError=m.error=code;
            if(code==='TEMPORARY' && r?.retry===true){
              m.due=clock()+Math.min(3600,30*2**Math.min(8,m.attempts-1))*1000;m.status='queued';
            }else m.status=code==='UNKNOWN'?'uncertain':'blocked';
          }
        });
        if(!r?.ok)break;
      }
    }finally{busy=false}
  }
}
export function health(s,source,ok,now,reason) {
  const prev=s.health[source]||{since:now,notified:false};
  if(ok){
    if(prev.notified)enqueue(s,{key:'restored/'+source+'/'+prev.since,title:'烛图 · '+source+'已恢复',
      body:'数据已恢复。断线期间不补发未经确认的交易信号。',at:now});
    delete s.health[source];return;
  }
  if(!prev.notified && now-prev.since>=180000){
    enqueue(s,{key:'fault/'+source+'/'+prev.since,title:'烛图 · '+source+'异常',
      body:reason+'，持续至少 3 分钟。受影响的提醒已暂停，请核对数据和服务状态。',at:now});
    prev.notified=true;
  }
  s.health[source]=prev;
}
