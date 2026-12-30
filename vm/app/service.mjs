import {createServer} from 'node:http';
import {randomUUID,timingSafeEqual} from 'node:crypto';
import {spawn} from 'node:child_process';
import {readFileSync,lstatSync} from 'node:fs';
import {readFile} from 'node:fs/promises';
import {homedir} from 'node:os';
import {join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {stateStore,sender,publicStatus} from './state.mjs';
import {makeMonitor,frames} from './monitor.mjs';
import {normalizeRules,checkRules} from './legacy.mjs';

const here=fileURLToPath(new URL('.',import.meta.url));
const conf=process.env.ATLAS_CONFIG_DIR||join(homedir(),'.config/klineatlas');
const data=process.env.ATLAS_DATA_DIR||join(homedir(),'.local/state/klineatlas');
function credential(){
  const key=join(conf,'access.key'),s=lstatSync(key);
  if(!s.isFile()||s.nlink!==1||s.uid!==process.getuid()||s.mode&0o077)throw Error('access file');
  const value=readFileSync(key,'utf8').trim();
  if(!/^[a-f0-9]{64}$/.test(value))throw Error('invalid access');
  return value;
}
export function python(file,input,check=false){
  return new Promise(resolve=>{
    const child=spawn('python3',['-I',join(here,file),...(check?['--check']:[])],
      {stdio:['pipe','pipe','ignore'],timeout:file==='mail.py'?60000:24000,
       env:{PATH:process.env.PATH,HOME:homedir(),ATLAS_CONFIG_DIR:conf,ATLAS_PIN:join(conf,'recipient'),LANG:'C.UTF-8'}});
    const fail={ok:false,code:'UNKNOWN'};
    let value='';
    child.on('error',()=>resolve(fail));child.stdin.on('error',()=>{});
    child.stdout.on('data',chunk=>{value+=chunk;if(value.length>1000000)child.kill()});
    child.on('close',code=>{
      try{
        const output=JSON.parse(value);
        resolve(code===0||output.ok===false||output.error?output:fail);
      }catch{resolve(fail)}
    });
    child.stdin.end(input?JSON.stringify(input):'');
  });
}
function deny(message='输入无效，请刷新后重试',status=400){throw Object.assign(Error('rejected'),{status,publicMessage:message})}
const stamp=(value,age)=>Number.isFinite(value)&&value>=Date.now()-age&&value<=Date.now()+2000;
function cache(get,max,ttl){
  const entries=new Map();
  return async (...args)=>{
    const key=args.join('/'),prev=entries.get(key),now=Date.now();
    if(prev && (prev.running || (prev.until>now && (!prev.close||prev.close>now))))return prev.job;
    if(entries.size>=max)entries.delete(entries.keys().next().value);
    const entry={running:true};
    entry.job=Promise.resolve().then(()=>get(...args)).then(d=>{
      entry.running=false;entry.until=Date.now()+ttl;
      if(d.asOf)entry.close=d.asOf+d.step;
      return d;
    }).catch(e=>{if(entries.get(key)===entry)entries.delete(key);throw e});
    entries.set(key,entry);return entry.job;
  };
}
export function sources(readPositions=()=>python('okx.py'),market=TMarket.fetchBars) {
  const positions=cache(async()=>{
    const d=await readPositions();
    if(!Array.isArray(d.items)||!stamp(d.time,45000))deny('只读持仓未同步，请检查 OKX 配置和网络',503);
    return d;
  },1,7000);
  let last=0;
  const bars=cache(async(id,frame)=>{
    if(!TMarket.validate(id,frame)||id.length>60)deny();
    const delay=Math.max(0,last-Date.now());
    if(delay>15000)deny('行情繁忙，请稍后刷新',429);
    last=Date.now()+delay+100;
    if(delay)await new Promise(r=>setTimeout(r,delay));
    const d=await market(id,frame);
    d.fetched=Date.now();
    if(!TEngine.fresh(d))deny('尚未收到最新收盘确认',503);
    return d;
  },160,10000);
  return {positions,bars};
}
export function createApp({store,access,positions,bars,mailReady=()=>false}){
  const dashboard=()=>({...publicStatus(store.read()),mailConfigured:mailReady()});
  async function api(action,b){
    const s=store.read();
    if(action==='status')return dashboard();
    if(action==='portfolio'){
      const portfolio=await positions();
      const current=store.read();
      return {...portfolio,settings:current.settings,settingsRev:current.settingsRev,
        records:current.records,monitor:dashboard()};
    }
    if(action==='bars')return bars(b.id,b.frame);
    if(action==='settings'){
      if(s.settingsRev!==b.rev)deny('参数已变化，请刷新后重试',409);
      const {fee,slip,min}=b;
      try{TEngine.thresholds(1,{fee,slip,min})}catch{deny()}
      return store.modify(next=>{next.settings={fee,slip,min};return {rev:++next.settingsRev}});
    }
    if(action==='record'){
      if(!TMarket.validate(b.id,b.frame)||b.rev!==s.settingsRev)deny('数据已变化，请刷新',409);
      if(b.action==='create'){
        const [p,d]=await Promise.all([positions(),bars(b.id,b.frame)]);
        if(!p.items.some(item=>item.instId===b.id)||!stamp(p.time,45000)||s.records[b.id]||
          d.asOf!==b.asOf||!TEngine.fresh(d))deny('持仓或收盘时点已变化，请刷新',409);
        const {p:point}=TEngine.analyse(d,s.settings);
        if(!(point.high>point.low)||!Number.isFinite(b.price)||b.price<point.c/10||b.price>point.c*10)deny();
        return store.modify(next=>{
          if(next.settingsRev!==b.rev||next.records[b.id])deny('该合约的记录已变化',409);
          next.records[b.id]={at:Date.now(),price:b.price,low:point.low,high:point.high,frame:b.frame,step:d.step};
          return {records:next.records,rev:++next.settingsRev};
        });
      }
      if(!['finish','clear'].includes(b.action)||!s.records[b.id]||b.at!==s.records[b.id].at)deny('记录已变化，请刷新',409);
      return store.modify(next=>{
        delete next.records[b.id];
        for(const f of Object.keys(frames))delete next.tPrior[b.id+'/'+f];
        return {records:next.records,rev:++next.settingsRev};
      });
    }
    if(action==='alerts'){
      if(b.method==='GET')return {rules:s.rules.map(r=>({...r,allowed:true,check:{end:s.prior[r.id]?.base?.end??null,pending:!!s.prior[r.id]?.pending}}))};
      if(!['DELETE','POST'].includes(b.method))deny();
      return store.modify(next=>{
        const rule=b.rule;
        if(!rule||typeof rule!=='object')deny();
        if(rule.id){
          const found=next.rules.find(x=>x.id===rule.id);
          if(!found||b.match!=='"'+found.revision+'"')deny('规则版本已变化',412);
          if(b.method==='DELETE'){
            next.rules=next.rules.filter(x=>x!==found);delete next.prior[found.id];
          }else{
            if(typeof rule.enabled!=='boolean')deny();
            found.enabled=rule.enabled;found.revision++;
          }
        }else{
          if(b.method!=='POST'||next.rules.length>=50)deny();
          try{next.rules=normalizeRules([...next.rules,{...rule,id:randomUUID(),revision:1,enabled:true}])}
          catch{deny('规则无效，请检查品种、价格、周期和静默时段')}
        }
        next.ruleRev++;return {};
      });
    }
    if(action==='inbox'){
      if(b.id)store.modify(n=>{const m=n.messages.find(x=>x.id===b.id);if(m)m.read=true});
      const rows=store.read().messages;
      const unread=rows.filter(x=>!x.read);
      return b.summary?{unread:unread.length,last:Math.max(0,...unread.filter(x=>!x.quiet).map(x=>x.at))}:{messages:rows};
    }
    deny('没有这个接口',404);
  }
  const server=createServer(async(req,res)=>{
    const root='127.0.0.1:'+server.address().port;
    function send(status,value,type='application/json'){
      if(res.destroyed||res.headersSent)return;
      res.writeHead(status,{'Content-Type':type+'; charset=utf-8','Cache-Control':'no-store',
        'Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff','X-Frame-Options':'DENY',
        'Cross-Origin-Resource-Policy':'same-origin','Cross-Origin-Opener-Policy':'same-origin',
        'Content-Security-Policy':"default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; script-src 'self'; connect-src 'self' https://fapi.binance.com wss://fstream.binance.com; object-src 'none'; form-action 'none'; frame-ancestors 'none'; base-uri 'none'"});
      res.end(Buffer.isBuffer(value)?value:JSON.stringify(value));
    }
    try{
      const path=req.url.split('?')[0];
      if(req.headers.host!==root)deny('请使用本机地址',403);
      if(path==='/health'&&req.method==='GET')return send(200,{app:'KLineAtlas VM',version:41});
      if(path.startsWith('/vm/')){
        if(req.method!=='POST'||req.headers.origin!=='http://'+root||
           req.headers['content-type']!=='application/json'||(req.headers['sec-fetch-site']&&req.headers['sec-fetch-site']!=='same-origin'))deny('请求来源无效',403);
        const key=Buffer.from(req.headers['x-atlas']||'');
        if(key.length!==access.length||!timingSafeEqual(key,Buffer.from(access)))deny('请重新输入访问码',401);
        let raw='';req.setEncoding('utf8');
        for await(const part of req){raw+=part;if(raw.length>32768)deny('请求太大',413)}
        let body;try{body=JSON.parse(raw)}catch{deny()}
        if(!body||typeof body!=='object'||Array.isArray(body))deny();
        return send(200,await api(path.slice(4),body));
      }
      if(!['GET','HEAD'].includes(req.method))deny('不支持的请求',405);
      const name=path==='/'?'index.html':path.slice(1);
      if(!/^[A-Za-z0-9-]+\.(html|css|js)$/.test(name))deny('页面不存在',404);
      let file;try{file=await readFile(join(here,'web',name))}catch{deny('页面不存在',404)}
      return send(200,file,{html:'text/html',css:'text/css',js:'text/javascript'}[name.split('.').pop()]);
    }catch(e){send(e.status||503,{message:e.publicMessage||'服务暂不可用，请稍后重试'})}
  });
  return server;
}
export function start(){
  process.umask(0o077);
  const access=credential(),store=stateStore(data),source=sources();
  let ready=false;
  const monitor=makeMonitor(store,{...source,checkRules});
  const flush=sender(store,event=>python('mail.py',event));
  async function config(){
    const checked=await python('mail.py',null,true);
    if(checked.ok&&!ready){
      store.modify(s=>{for(const m of s.outbox)if(m.status==='blocked'&&['CONFIG','AUTH','TLS'].includes(m.error)){
        m.status='queued';m.due=Date.now();
      }});
    }
    ready=!!checked.ok;
  }
  const server=createApp({store,access,...source,mailReady:()=>ready});
  server.listen(8742,'127.0.0.1',()=>{
    const every=(fn,delay)=>{const tick=()=>fn().catch(()=>console.error('检查失败，请查看服务状态'));tick();setInterval(tick,delay)};
    every(config,60000);
    every(monitor.checkT,20000);
    every(monitor.checkDesk,12000);
    every(async()=>{if(ready)await flush()},5000);
    console.log('烛图已启动 · 仅监听 127.0.0.1:8742');
  });
  return server;
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url))start();
