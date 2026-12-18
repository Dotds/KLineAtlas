'use strict';
// Read only the visible prefix. This module never emits confirmed structure events.
globalThis.AtlasStudies=(()=>{
  const average=(rows,i,n)=>i+1<n?null:rows.slice(i+1-n,i+1).reduce((sum,b)=>sum+b.c,0)/n;
  const ny=new Intl.DateTimeFormat('sv-SE',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
  const stamp=(t,market)=>market==='us'?ny.format(t):new Date(t+8*3600000).toISOString().slice(0,16).replace('T',' ');
  const pct=n=>(n>0?'+':'')+n.toFixed(2)+'%';
  function intraday(rows,market='rolling',minutes=360){
    const last=rows.at(-1),session=['cn','hk','us'].includes(market);
    const day=stamp(last.t,market).slice(0,10);
    const axis=market==='us'?'纽约时间':'UTC+8';
    let begin=rows.length-1;
    const start=last.t-(minutes-1)*60000;
    while(begin>0&&(session?stamp(rows[begin-1].t,market).startsWith(day):rows[begin-1].t>=start))begin--;
    const clock=i=>stamp(rows[i].t,market).slice(11);
    const minute=i=>{const t=clock(i);return +t.slice(0,2)*60+ +t.slice(3)};
    const lunch=market==='cn'?690:market==='hk'?720:0;
    const length=market==='cn'?240:market==='hk'?330:390;
    const offset=i=>{
      const m=minute(i);
      return m-570-(lunch&&m>=780?780-lunch:0);
    };
    const regular=session&&minute(begin)>=570&&offset(rows.length-1)<length;
    const prior=regular&&begin&&minute(begin)===570&&minute(begin-1)===(market==='cn'?899:959)&&rows[begin-1].closed;
    const base=prior?rows[begin-1].c:rows[begin].o;
    const note=prior?'前收':regular&&minute(begin)===570?'开盘':'起点';
    const pos=[],mean=[];
    let total=0,vol=0,estimated=false;
    for(let i=begin;i<rows.length;i++){
      const b=rows[i];
      pos[i]=regular?(offset(i)+.5)/length:(b.t-rows[begin].t)/Math.max(60000,last.t-rows[begin].t);
      if(b.v>0){
        const exact=Number.isFinite(b.turnover)&&b.turnover>0;
        total+=exact?b.turnover:(b.h+b.l+b.c)/3*b.v;vol+=b.v;
        if(!exact)estimated=true;
      }
      mean[i]=vol>0?total/vol:null;
      if(b.v==null)mean[i]=null;
    }
    const ticks=regular?
      (market==='cn'?[[0,'09:30'],[.25,'10:30'],[.5,'11:30/13:00'],[.75,'14:00'],[1,'15:00']]:
       market==='hk'?[[0,'09:30'],[150/330,'12:00/13:00'],[1,'16:00']]:
       [[0,'09:30'],[.5,'12:45'],[1,'16:00']]):
      [0,.25,.5,.75,1].map(f=>[f,stamp(rows[begin].t+Math.round((last.t-rows[begin].t)*f/60000)*60000,market).slice(11)]);
    return {begin,base,note,pos,mean,ticks,axis,market,estimated,session,regular,day,clock,length};
  }
  function shape(b){
    const span=b.h-b.l,body=Math.abs(b.c-b.o);
    if(!span)return '';
    const top=b.h-Math.max(b.o,b.c),bot=Math.min(b.o,b.c)-b.l;
    if(top>=span*.55&&top>=body*2)return '长上影';
    if(bot>=span*.55&&bot>=body*2)return '长下影';
    return body/span<=.08?'十字星':'';
  }
  function inspect(rows,result,options={}){
    const i=rows.length-1,b=rows[i],prev=rows[i-1];
    if(!b)return null;
    const line=options.line?intraday(rows,options.market,options.minutes):null;
    const ma=[5,10,20].map(n=>average(rows,i,n));
    const [a,m,l]=ma;
    const trend=l==null?'均线积累中':a>m&&m>l?'均线多头排列':a<m&&m<l?'均线空头排列':'均线交织';
    const highLow=rows.slice(Math.max(0,i-20),i);
    const high=i>=20?Math.max(...highLow.map(r=>r.h)):null;
    const low=i>=20?Math.min(...highLow.map(r=>r.l)):null;
    const ratio=AtlasEngine.volume(rows,i);
    const candle=shape(b);
    // The engine at the coming close uses the 14 ranges immediately BEFORE this bar.
    const atr=i<15?result.atr:rows.slice(i-14,i).reduce((sum,r,k)=>{
      const c=rows[i-15+k].c;
      return sum+Math.max(r.h-r.l,Math.abs(c-r.h),Math.abs(c-r.l));
    },0)/14;
    const buf=.1*atr;
    const levels=result.zones.filter(z=>z.at<=i&&(z.a==null||i-z.a<120)).map(z=>{
      const up=z.side==='h',edge=up?z.high:z.low,trigger=edge+(up?buf:-buf);
      const distance=Math.max(0,z.low-b.c,b.c-z.high)/b.c;
      const through=up?b.c>trigger:b.c<trigger;
      const touched=up?b.h>trigger:b.l<trigger;
      const title=through?(up?'上破压力':'下破支撑'):touched?(up?'冲高回落':'下探收回'):
        distance===0?(up?'测试压力':'测试支撑'):distance<=.003?(up?'接近压力':'接近支撑'):'';
      return {up,trigger,edge,distance,title,through,touched,z};
    }).sort((x,y)=>Number(y.through)-Number(x.through)||x.distance-y.distance);
    const zone=!b.closed&&levels.find(v=>v.title);
    let retest=null;
    if(!b.closed)for(const watch of (result.tracking||[]).slice().reverse()){
      const {zone:z,i:origin}=watch.event,up=z.side==='h';
      if(i<=origin||i-origin>10)continue;
      const failed=up?b.c<z.low:b.c>z.high;
      const test=!watch.tested&&b.h>=z.low&&b.l<=z.high;
      if(!failed&&!test)continue;
      const title=failed?(up?'突破承压':'跌破收回'):up?(b.c>z.high?'回踩反弹':'回踩测试'):(b.c<z.low?'反抽受阻中':'反抽测试');
      retest={title,up,edge:up?z.low:z.high,origin};break;
    }
    const extreme=high==null?'':b.c>high?'越过前20高点':b.c<low?'跌破前20低点':b.h>high?'刷新20根高点':b.l<low?'刷新20根低点':'';
    const ref=line?line.mean[i]:a,old=line?line.mean[i-1]:average(rows,i-1,5);
    const crossed=prev&&ref!=null&&old!=null?(b.c>ref&&prev.c<=old?'上穿':b.c<ref&&prev.c>=old?'下穿':''):'';
    const cross=crossed?crossed+(line?'均价':'MA5'):'';
    const volume=ratio>=1.5?'放量':b.closed&&ratio!=null&&ratio<.6?'缩量':'';
    const relative=ref==null?'':(b.c===ref?'持平于':b.c>ref?'高于':'低于')+(line?'均价':'MA5');
    const title=zone?.title||retest?.title||extreme||cross||candle||volume||relative||(b.c===b.o?'平盘':b.c>b.o?'阳线':'阴线');
    const reasons=[zone?.title,retest?.title,extreme,cross,candle,volume,relative].filter(Boolean);
    return {b,i,line,trend,ma,high,low,ratio,candle,volume,levels,zone,retest,extreme,ref,cross,title,
      change:prev?pct((b.c/prev.c-1)*100):null,notes:[...new Set(reasons)].filter(v=>v!==title)};
  }
  return {average,intraday,inspect,shape,stamp,pct};
})();
