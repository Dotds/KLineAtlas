/* Read-only USDⓈ-M futures. Internal keys always end in .P, even for BTC. */
'use strict';
globalThis.AtlasPerps=(()=>{
  const rest='https://fapi.binance.com/fapi/v1/',ws='wss://fstream.binance.com/';
  const U=AtlasInstruments,contracts=new Map(U.defaults);
  const keys=[...contracts.keys()],has=s=>contracts.has(s);
  let directory=null;
  const available=s=>has(s)&&(!directory||directory.has(s));
  const lookup=input=>U.resolve(input,directory||contracts);
  function enroll(key){
    if(!has(key)){
      if(!directory?.has(key))throw Error('合约尚未验证');
      contracts.set(key,directory.get(key));keys.push(key);
    }
    return contracts.get(key);
  }
  function forget(){
    for(const key of keys.splice(U.defaults.size))contracts.delete(key);
  }
  async function discover(signal){
    const data=U.directory(await request('exchangeInfo',signal));
    if(signal.aborted||!data.has('BTCUSDT.P'))throw Error('目录不完整');
    directory=data;
    for(const key of keys)if(data.has(key))contracts.set(key,data.get(key));
    return data;
  }
  function pair(key){
    if(!has(key))throw Error('未知永续合约');
    return key.slice(0,-2);
  }
  const tick=s=>contracts.get(s)?.tick??.01;
  const positive=x=>(typeof x==='number'||(typeof x==='string'&&/^\d+(?:\.\d+)?$/.test(x)))&&
    Number.isFinite(+x)&&+x>0;
  const recent=(t,n,age=15000)=>Number.isSafeInteger(t)&&t>=n-age&&t<=n+5000;
  function snapshots(rows,now=Date.now()){
    if(!Array.isArray(rows))throw Error('缺少合约行情');
    const out={};
    for(const x of rows){
      const s=x.symbol+'.P';
      if(available(s)&&positive(x.lastPrice)&&positive(x.openPrice)&&recent(x.closeTime,now,90000))
        out[s]={price:+x.lastPrice,prev:+x.openPrice,t:x.closeTime,source:'币安永续',snapshot:true};
    }
    if(!Object.keys(out).length)throw Error('合约快照已过期');
    return out;
  }
  function packet({stream,data:d},target,now=Date.now()){
    if(!d||!recent(d.E,now)||typeof d.s!=='string'||(d.st!=null&&+d.st!==1))return;
    const s=d.s+'.P',name=d.s.toLowerCase()+'@';
    if(!available(s))return;
    if(stream===name+'miniTicker'&&d.e==='24hrMiniTicker'&&positive(d.c)&&positive(d.o))
      return {kind:'quote',s,value:{price:+d.c,prev:+d.o,t:d.E,source:'币安永续'}};
    if(s!==target)return;
    if(stream===name+'markPrice@1s'&&d.e==='markPriceUpdate'&&positive(d.p)&&positive(d.i)){
      const rate=d.r!==''&&d.r!=null&&Number.isFinite(+d.r)?+d.r:null;
      return {kind:'mark',s,value:{price:+d.p,index:+d.i,rate,t:d.E,next:Number.isSafeInteger(d.T)&&d.T>now&&d.T-now<=86400000?d.T:null}};
    }
    if(stream===name+'aggTrade'&&d.e==='aggTrade'&&Number.isSafeInteger(d.a)&&positive(d.p)&&positive(d.q)&&recent(d.T,now,20000)&&typeof d.m==='boolean')
      return {kind:'trade',s,value:{price:+d.p,qty:+d.q,t:d.T,seq:d.a,buy:!d.m}};
    if(stream===name+'depth5@500ms'&&d.e==='depthUpdate'&&Number.isSafeInteger(d.u)){
      const valid=(a,dir)=>Array.isArray(a)&&a.length===5&&a.every(([p,v],i)=>positive(p)&&positive(v)&&(!i||dir*(+p-a[i-1][0])>0));
      if(!valid(d.b,-1)||!valid(d.a,1)||+d.b[0][0]>=+d.a[0][0])return;
      return {kind:'book',s,value:{seq:d.u,t:d.E,bids:d.b.map(([p,v])=>[+p,+v]),asks:d.a.map(([p,v])=>[+p,+v])}};
    }
  }
  async function request(path,signal){
    const ctrl=new AbortController(),stop=()=>ctrl.abort(),timer=setTimeout(stop,16000);
    signal.addEventListener('abort',stop,{once:true});
    try{
      if(signal.aborted)stop();
      const r=await fetch(rest+path,{signal:ctrl.signal,credentials:'omit',cache:'no-store',referrerPolicy:'no-referrer'});
      if(!r.ok){
        const e=Error([451,403].includes(r.status)?'当前网络或地区不可用':r.status===429?'请求限频':'交易所返回 '+r.status);
        e.stop=[403,451,418,400].includes(r.status);e.slow=r.status===429;throw e;
      }
      return await r.json();
    }finally{clearTimeout(timer);signal.removeEventListener('abort',stop)}
  }
  function url(type,streams){return ws+type+'/stream?streams='+streams.join('/')}
  function topics(target){
    const data=keys.filter(available).map(s=>pair(s).toLowerCase()+'@miniTicker');
    if(!available(target))return [url('market',data)];
    const s=pair(target).toLowerCase();
    return [url('market',[...data,s+'@aggTrade',s+'@markPrice@1s']),url('public',[s+'@depth5@500ms'])];
  }
  // Top-of-book and aggregate trades use separate public and market routes.
  let lastSnapshot=0;
  function subscribe(target,send){
    let dead=false,timer;
    const seen=new Map();
    const ctrl=new AbortController();
    async function load(){
      if(dead)return;
      let delay=30000;
      try{
        if(keys.some(s=>available(s)&&Date.now()-(seen.get(s)||0)>15000)&&Date.now()-lastSnapshot>25000){
          const data=snapshots(await request('ticker/24hr',ctrl.signal));
          if(dead)return;
          lastSnapshot=Date.now();
          for(const [s,value] of Object.entries(data))if(Date.now()-(seen.get(s)||0)>15000)send({kind:'quote',s,value});
        }
      }catch(e){if(e.stop||dead)return;delay=60000}
      if(!dead)timer=setTimeout(load,delay);
    }
    load();
    const cancels=topics(target).map((endpoint,i)=>{
      let socket,retry,watch,delay=2000;
      function clear(){
        clearTimeout(watch);
        if(socket){socket.onmessage=socket.onclose=socket.onerror=null;socket.close();socket=null}
      }
      function lost(){
        clear();if(dead)return;
        send({kind:i?'depthLost':'marketLost'});
        retry=setTimeout(start,delay);delay=Math.min(60000,delay*2);
      }
      function start(){
        if(dead)return;
        try{
          socket=new WebSocket(endpoint);
          const reset=()=>{clearTimeout(watch);watch=setTimeout(lost,20000)};
          reset();socket.onerror=socket.onclose=lost;
          socket.onmessage=e=>{
            let item;try{item=packet(JSON.parse(e.data),target)}catch{return}
            if(!item||dead)return;
            if(item.kind==='quote'||item.kind==='trade')seen.set(item.s,Date.now());
            delay=2000;reset();send(item);
          };
        }catch{lost()}
      }
      start();return ()=>{clearTimeout(retry);clear()};
    });
    return ()=>{dead=true;clearTimeout(timer);ctrl.abort();cancels.forEach(f=>f())};
  }
  function barsPath(s,f){
    AtlasFeed.next(0,f);
    return 'klines?symbol='+pair(s)+'&interval='+f+'&limit=499';
  }
  function parseBars(raw,f,now=Date.now()){
    const rows=AtlasFeed.history(raw,f,now),last=rows.at(-1);
    if(last.t>now+5000||now-AtlasFeed.next(last.t,f)>15000)throw Error('交易所历史尚未更新');
    return rows;
  }
  function apply(rows,msg,s,f,now=Date.now()){
    if(!recent(msg.E,now)||msg.st!=null&&+msg.st!==1)throw Error('推送过期或市场不符');
    return AtlasFeed.update(rows,msg,pair(s),f);
  }
  // Keep the most recent verified frames visible while reconnecting.
  function connect(s,f,send){
    if(!available(s)){send({state:'paused',rows:[],note:'当前无在交易的币安合约'});return ()=>{}}
    const path=barsPath(s,f),endpoint=ws+'market/ws/'+pair(s).toLowerCase()+'@kline_'+f;
    let closed=false,socket,ctrl,retry,watch,delay=2500,rows=[],lastEvent=0;
    function clear(){
      clearTimeout(watch);clearTimeout(retry);ctrl?.abort();
      if(socket){socket.onmessage=socket.onerror=socket.onclose=null;socket.close();socket=null}
    }
    function failed(reason,err={}){
      clear();if(closed)return;
      const ms=err.slow?60000:delay;
      send({state:'paused',rows,note:reason+(rows.length?' · 上次图表':'')+(err.stop?' · 请检查来源':' · '+Math.ceil(ms/1000)+' 秒后回补')});
      if(!err.stop)retry=setTimeout(load,ms);
      delay=Math.min(delay*2,30000);
    }
    async function load(){
      if(closed)return;
      ctrl=new AbortController();
      try{
        const data=await request(path,ctrl.signal);
        if(closed)return;
        rows=parseBars(data,f);lastEvent=0;
        send({state:'history',rows,note:'历史快照 · 等待推送'});
        if(closed)return;
        socket=new WebSocket(endpoint);
        const reset=()=>{clearTimeout(watch);watch=setTimeout(()=>failed('推送超时'),20000)};
        reset();socket.onclose=socket.onerror=()=>failed('推送中断');
        socket.onmessage=e=>{
          if(closed)return;
          try{
            const msg=JSON.parse(e.data),now=Date.now();
            if(lastEvent&&msg.E<=lastEvent)return;
            const next=apply(rows,msg,s,f,now);
            if(next===rows)return;
            rows=next;lastEvent=msg.E;delay=2500;reset();
            send({state:'stream',rows,note:'K 线推送',lag:now-msg.E});
          }catch(e){failed('重新核对 K 线')}
        };
      }catch(e){failed(e.stop||e.slow?e.message:'历史暂不可用',e)}
    }
    load();
    return ()=>{closed=true;clear()};
  }
  return {keys,contracts,has,available,discover,enroll,lookup,forget,tick,pair,topics,barsPath,positive,packet,apply,parseBars,snapshots,connect,subscribe};
})();
