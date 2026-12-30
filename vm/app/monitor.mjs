import './web/t-market.js';
import './web/t-engine.js';
import {enqueue,health} from './state.mjs';
export const frames={'5m':300000,'15m':900000,'1H':3600000,'4H':14400000};
const stamp=ms=>new Date(ms+28800000).toISOString().slice(0,16).replace('T',' ');
const add=(s,id,frame,result,precision,at,mark)=>{
  const {p,asOf,title,reason,kind}=result;
  const num=n=>n.toFixed(precision);
  const expired=kind==='invalid';
  const key=expired?['expire',id,frame,mark.at].join('/'):[id,frame,kind,asOf].join('/');
  const cost=expired?'':(kind==='buy'?'按确认价估算净价差 ':'到支撑上沿的估算净空间 ')+result.net.toFixed(2)+'%';
  const msg=['OKX 永续 · '+id+' · '+frame,'收盘 '+stamp(asOf)+'（北京时间） · '+num(p.c),
    p.label+'。'+reason,'支撑 '+num(p.low)+' – '+num(p.lower)+'　压力 '+num(p.upper)+' – '+num(p.high),
    cost,mark?'记录时区间 '+num(mark.low)+' – '+num(mark.high)+'。收盘越界或超过 16 个收盘时点失效。':'收盘突破前高或跌破前低，原区间失效。',
    '仅为收盘观察，下一根收盘后重算。实际价格可能已变化，请核对页面。未下单。'].filter(Boolean);
  enqueue(s,{key,title:'烛图 · '+id.split('-')[0]+' '+frame+' '+title,body:msg.join('\n'),at});
};
export function observe(s,id,frame,d,now){
  if(!TMarket.validate(id,frame)||d.step!==frames[frame]||!TEngine.fresh(d,now))throw Error('stale');
  const mark=s.records[id];
  if(mark && mark.frame!==frame)return;
  const key=id+'/'+frame,prev=s.tPrior[key];
  if(prev && prev.asOf>=d.asOf)return;
  const result=TEngine.analyse(d,s.settings,mark);
  // A new or discontinuous feed establishes a baseline. Invalidation is sticky for a manual round.
  const valid=prev && d.asOf===prev.asOf+d.step;
  const invalid=mark && result.kind==='invalid';
  if((valid && ['buy','sell'].includes(result.kind))||invalid)
    add(s,id,frame,result,d.precision,now,mark);
  s.tPrior[key]={asOf:d.asOf,kind:result.kind};
}
export function prune(s,items){
  const ids=new Set(items.map(x=>x.instId));
  for(const id of Object.keys(s.records))if(!ids.has(id))delete s.records[id];
  for(const key of Object.keys(s.tPrior))if(!ids.has(key.split('/')[0]))delete s.tPrior[key];
}
export function makeMonitor(store,{positions,bars,checkRules,clock=Date.now}){
  let checking=false,evaluating=false;
  async function checkT(){
    if(checking||store.read().paused)return;
    checking=true;
    try{
      const portfolio=await positions();
      const now=clock();
      if(!Number.isFinite(portfolio.time)||now-portfolio.time>60000||portfolio.time>now+2000)throw Error('stale');
      const work=[];
      store.modify(s=>{prune(s,portfolio.items)});
      const snap=store.read();
      for(const {instId:id} of portfolio.items){
        const record=snap.records[id];
        for(const [frame,step] of Object.entries(frames)){
          if(record&&record.frame!==frame)continue;
          const prev=snap.tPrior[id+'/'+frame],cut=Math.floor(now/step)*step;
          if(now>=cut+2000&&(!prev||prev.asOf<cut))work.push({id,frame});
        }
      }
      const results=[];
      let errors=0;
      const worker=async()=>{
        while(work.length){
          const {id,frame}=work.shift();
          try{
            const data=await bars(id,frame);
            results.push({id,frame,data});
          }catch{errors++}
        }
      };
      await Promise.all(Array.from({length:4},worker));
      const at=clock();
      if(at-portfolio.time>=65000)throw Error('stale');
      store.modify(s=>{
        if(s.paused||s.settingsRev!==snap.settingsRev)return;
        for(const {id,frame,data} of results){
          if(s.records[id]?.at!==snap.records[id]?.at)continue;
          try{observe(s,id,frame,data,at)}catch{errors++}
        }
        s.monitor.okx={at,errors,checked:results.length,positions:portfolio.items.length};
        health(s,'OKX 监测',!errors,at,'部分 K 线无法确认');
      });
    }catch{
      store.modify(s=>{
        s.monitor.okx={at:clock(),errors:1,account:false};
        health(s,'OKX 监测',false,clock(),'无法核对只读持仓或行情');
      });
    }finally{checking=false}
  }
  async function checkDesk(){
    if(evaluating||store.read().paused)return;
    evaluating=true;
    try{
      const snap=store.read();
      const result=await checkRules(snap.rules,snap.prior,{now:clock()});
      store.modify(s=>{
        if(s.paused||s.ruleRev!==snap.ruleRev)return;
        s.prior=result.prior;
        for(const e of result.events){
          const rule=s.rules.find(r=>r.id===e.message.rule && r.enabled);
          if(!rule)continue;
          enqueue(s,e);
          if(!rule.repeat){rule.enabled=false;rule.revision++;s.ruleRev++}
        }
        s.monitor.desk={at:clock(),errors:result.errors};
        health(s,'看盘提醒',!result.errors,clock(),'部分币安规则无法核对');
      });
    }catch{
      store.modify(s=>{s.monitor.desk={at:clock(),errors:1};health(s,'看盘提醒',false,clock(),'规则检查失败')});
    }finally{evaluating=false}
  }
  return {checkT,checkDesk};
}
