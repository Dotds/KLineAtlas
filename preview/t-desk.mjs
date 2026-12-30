// Single-user local server. No credential input, generic URL proxy, logs or order routes.
import {createServer} from 'node:http';
import {randomBytes} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {resolve} from 'node:path';
import './t-market.js';

const dist=new URL('./dist/',import.meta.url);
const reader=new URL('../okx/view.mjs',import.meta.url);
const types={html:'text/html',js:'text/javascript',css:'text/css'};
async function readPrivate(){
  const {call}=await import(reader);
  const r=await call({name:'get_contract_positions',arguments:{}});
  if(r.isError) throw Error('unavailable');
  return JSON.parse(r.content[0].text);
}
function select(snapshot) {
  const stamp=Date.parse(snapshot?.asOf?.SWAP), age=Date.now()-stamp;
  if(snapshot?.readOnly!==true || snapshot?.demo!==false || !Number.isFinite(age) ||
     age < -2000 || age>45000 || !Array.isArray(snapshot.positions)) throw Error('invalid');
  const items=[];
  for (const p of snapshot.positions) {
    if(p.instType!=='SWAP' || p.ccy!=='USDT' || p.side!=='long' || !TMarket.validate(p.instId,'15m')) continue;
    const {instId,contracts,lever,avgPx,markPx,upl,mgnMode}=p;
    if(![contracts,avgPx,markPx].every(x=>Number.isFinite(+x)&&+x>0) ||
        upl==null || upl==='' || !Number.isFinite(+upl) ||
        !['cross','isolated'].includes(mgnMode)) throw Error('invalid');
    items.push({instId,contracts:+contracts,avg:+avgPx,mark:+markPx,pnl:+upl,
      lever:+lever>0&&Number.isFinite(+lever)?+lever:null,mode:mgnMode});
  }
  if(new Set(items.map(p=>p.instId)).size!==items.length) throw Error('duplicate');
  return {time:stamp,items,excluded:snapshot.positions.length-items.length};
}

export function createDesk({provider=readPrivate,publicData=TMarket.fetchBars,folder=dist}={}) {
  const token=randomBytes(24).toString('hex');
  let reading=null, pending=0;
  const server=createServer(async(req,res)=>{
    const host='127.0.0.1:'+server.address().port;
    const send=(code,data,type='application/json')=>{
      if(res.destroyed || res.headersSent) return;
      res.writeHead(code,{'Cache-Control':'no-store','Content-Type':type+'; charset=utf-8',
        'X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer',
        'Cross-Origin-Resource-Policy':'same-origin','X-Frame-Options':'DENY',
        'Cross-Origin-Opener-Policy':'same-origin'});
      res.end(typeof data==='string'||Buffer.isBuffer(data)?data:JSON.stringify(data));
    };
    if(req.headers.host!==host) return send(403,{});
    const path=req.url;
    if(path==='/t-api/positions'||path.startsWith('/t-api/candles?')){
      const h=req.headers;
      if(req.method!=='POST'||h.origin!=='http://'+host||h['x-atlas']!==token||
         (h['sec-fetch-site']&&h['sec-fetch-site']!=='same-origin') ||
         h['transfer-encoding'] || Number(h['content-length']||0)!==0) return send(403,{});
      if(path==='/t-api/positions'){
        try{
          if(!reading) reading=Promise.resolve().then(provider).then(select).finally(()=>{reading=null});
          return send(200,await reading);
        }catch{return send(503,{error:'只读持仓暂不可用，请检查本机连接和权限'});}
      }
      const q=new URLSearchParams(path.split('?')[1]), id=q.get('id'), frame=q.get('frame');
      if(q.size!==2||!TMarket.validate(id,frame)||id.length>56) return send(400,{});
      if(pending>=12) return send(429,{error:'请求较多，请稍后刷新'});
      const controller=new AbortController();
      res.once('close',()=>controller.abort());
      pending++;
      try{const data=await publicData(id,frame,{signal:controller.signal});return send(200,data);}
      catch(e){
        const safe=/^[\u4e00-\u9fa5 A-Z，0-9]{1,36}$/.test(e.message)?e.message:'公开行情不可用';
        return send(503,{error:safe});
      }finally{pending--;}
    }
    if(req.method!=='GET' && req.method!=='HEAD') return send(405,{});
    if(path==='/t-ready') return send(200,{app:'KLineAtlas-T40'});
    const file=path==='/'?'index.html':path.split('?')[0].slice(1);
    if(!/^[a-zA-Z0-9-]+\.(html|js|css)$/.test(file)) return send(404,{});
    try{
      let bin=await readFile(new URL(file,folder));
      if(file==='t.html'){
        res.setHeader('Content-Security-Policy',"default-src 'self'; connect-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'; object-src 'none'");
        bin=bin.toString().replace('content="desk-local-token"', 'content="'+token+'"');
      }
      return send(200,bin,types[file.split('.').pop()]);
    }catch{return send(404,{});}
  });
  return server;
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const server=createDesk();
  server.on('error',()=>{console.error('无法启动，请检查本机端口 8741。');process.exitCode=1});
  server.listen(8741,'127.0.0.1',()=>console.log('烛图 · 做 T 信号 http://127.0.0.1:8741/t.html'));
}
