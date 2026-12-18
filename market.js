/* Public reader for personal, opt-in research. No JSONP, account keys or order API. */
'use strict';
globalThis.AtlasMarket=(()=>{
  const cn=s=>/^\d{6}\.(SH|SZ)$/.test(s);
  const us=s=>/^[A-Z]{1,6}(-[A-Z])?\.US$/.test(s);
  const hk=s=>/^\d{1,5}\.HK$/.test(s);
  const perp=s=>!!globalThis.AtlasPerps?.has(s);
  const crypto=s=>/^[A-Z0-9]{2,14}USDT$/.test(s);
  const daily=['1d','1w','1M'];
  function ref(s){
    const sym=s.split('.')[0];
    if(cn(s))return s.slice(-2).toLowerCase()+sym;
    if(hk(s))return 'hk'+sym.padStart(5,'0');
    if(us(s))return 'us'+sym;
    throw Error('当前代码不支持网页行情');
  }
  const frames=(s,source='web')=>crypto(s)||perp(s)||source==='broker'?null:s==='XAU_USD'?[]:
    cn(s)&&source==='web'?['1m','5m','15m','30m','1h',...daily]:daily;
  const isPrice=x=>Number.isFinite(+x)&&+x>0;
  const clocks={};
  function clock(s,t){
    if(!clocks[s])clocks[s]=new Intl.DateTimeFormat('en-GB',{timeZone:us(s)?'America/New_York':hk(s)?'Asia/Hong_Kong':'Asia/Shanghai',
      year:'numeric',month:'2-digit',day:'2-digit',weekday:'short',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'});
    return Object.fromEntries(clocks[s].formatToParts(t).map(p=>[p.type,p.value]));
  }
  function localTime(s,raw){
    const str=raw.replace(/[-/ :]/g,'');
    if(!/^\d{12}(\d\d)?$/.test(str))throw Error('来源时间格式不匹配');
    const Y=+str.slice(0,4),M=+str.slice(4,6),D=+str.slice(6,8),h=+str.slice(8,10),m=+str.slice(10,12),ss=+str.slice(12);
    const u=Date.UTC(Y,M-1,D,h,m,ss);
    const d=new Date(u);
    if(Y<1970||d.getUTCFullYear()!==Y||d.getUTCMonth()!==M-1||d.getUTCDate()!==D||h>23||m>59||ss>59)throw Error('来源时间无效');
    if(!us(s))return u-28800000;
    const p=clock(s,u);
    return 2*u-Date.UTC(+p.year,+p.month-1,+p.day,+p.hour,+p.minute,+p.second);
  }
  function session(s,t=Date.now()){
    if(crypto(s)||perp(s))return '全天';
    if(s==='XAU_USD')return '快照';
    const x=clock(s,t),m=+x.hour*60+(+x.minute);
    if(['Sat','Sun'].includes(x.weekday)||m<570||m>=(cn(s)?900:960))return '常规盘外';
    if(!us(s)&&m>=(hk(s)?720:690)&&m<780)return '午休';
    return '常规时段';
  }
  function health(s,q,now=Date.now()){
    if(!q)return '待连接';
    if(q.off)return '中断';
    if(q.t>now+30000)return '时间异常';
    if(perp(s))return q.snapshot?(now-q.t>45000?'过期':'快照'):(now-q.t>15000?'过期':'推送');
    if(crypto(s))return now-q.t>15000?'过期':'推送';
    if(s==='XAU_USD')return now-q.t>60000?'过期':'快照';
    if(now-q.t>4*86400000)return '过期';
    const phase=session(s,now);
    if(phase!=='常规时段')return phase;
    return now-q.t>90000?'延迟':'快照';
  }
  function parseQuotes(raw,symbols){
    const want=new Map(symbols.map(s=>[ref(s),s])),result={};
    for(const line of raw.split(';')){
      const a=line.trim().match(/^v_([\w.-]+)="([^"]+)"$/),s=want.get(a?.[1]);
      if(!s)continue;
      const v=a[2].split('\x7e');
      if(v.length<35||!isPrice(v[3])||!isPrice(v[4]))continue;
      const name=us(s)?v[2].split('.')[0]:v[2];
      if(name!==ref(s).slice(2))continue;
      let t;
      try{t=localTime(s,v[30])}catch{continue}
      if(!Number.isSafeInteger(t)||t>Date.now()+30000)continue;
      const list=start=>Array.from({length:5},(_,i)=>[+v[start+2*i],+v[start+2*i+1]]).filter(a=>a.every(isPrice));
      let book=null;
      if(cn(s)){
        const bids=list(9),asks=list(19);
        if(bids.length&&asks.length&&bids[0][0]<=asks[0][0])book={bids,asks,t};
      }
      result[s]={price:+v[3],prev:+v[4],t,source:'腾讯参考',book,
        full:us(s)&&/^[A-Z-]+\.[A-Z]{1,5}$/.test(v[2])?'us'+v[2]:ref(s)};
    }
    return result;
  }
  async function request(url,signal,gb=false){
    const c=new AbortController(),abort=()=>c.abort(),timer=setTimeout(abort,16000);
    if(signal?.aborted)abort();
    signal?.addEventListener('abort',abort,{once:true});
    try{
      const r=await fetch(url,{credentials:'omit',referrerPolicy:'no-referrer',cache:'no-store',signal:c.signal});
      if(!r.ok)throw Error(r.status===429?'限频，稍后重试':r.status===503&&url.startsWith('./api/')?'请配置本机行情密钥':'行情不可用 '+r.status);
      return gb?new TextDecoder('gb18030').decode(await r.arrayBuffer()):await r.json();
    }finally{clearTimeout(timer);signal?.removeEventListener('abort',abort)}
  }
  async function quotes(symbols,signal,ths=false){
    if(ths){
      const r=await request('./api/hithink?symbols='+symbols.join(','),signal);
      const result={};
      for(const s of symbols){
        const q=r.quotes?.[s];
        if(q&&isPrice(q.price)&&Number.isSafeInteger(q.t))result[s]={...q,source:'同花顺'};
      }
      return result;
    }
    return parseQuotes(await request('https://qt.gtimg.cn/q='+symbols.map(ref).join(','),signal,true),symbols);
  }
  const periods={'1m':'m1','5m':'m5','15m':'m15','30m':'m30','1h':'m60','1d':'day','1w':'week','1M':'month'};
  function parseBars(payload,s,f,id){
    const key=periods[f],raw=payload?.data?.[id]?.[key];
    if(payload.code!==0||!Array.isArray(raw)||raw.length<3)throw Error('该市场暂无可核对的 K 线');
    const minute=key[0]==='m'&&key!=='month';
    const rows=raw.map(([time,o,c,h,l,v],i)=>{
      const t=minute?localTime(s,time)-Number(key.slice(1))*60000:Date.parse(time+'T00:00:00Z');
      if(t>Date.now()+86400000)throw Error('来源时间异常');
      return {t,o:+o,h:+h,l:+l,c:+c,v:v==null||v===''?null:+v,closed:i<raw.length-1};
    });
    return AtlasFeed.series(rows,f);
  }
  async function stocks(s,f,src,signal,cached){
    if(src==='broker')return (await AtlasFeed.privateBars(s,f,signal)).rows;
    if(!frames(s,src).includes(f))throw Error('不支持该周期');
    if(src==='ths'&&cn(s)){
      const x=await request('./api/hithink?'+new URLSearchParams({symbol:s,frame:f}),signal);
      if(x.symbol!==s||x.frame!==f||x.source!=='hithink')throw Error('同花顺响应不匹配');
      return AtlasFeed.series(x.rows,f);
    }
    let id=ref(s);
    if(us(s)){
      const q=cached?.full?cached:(await quotes([s],signal))[s];
      if(!q?.full||!q.full.startsWith(id+'.'))throw Error('未确认美股交易场所');
      id=q.full;
    }
    const path=daily.includes(f)?'https://web.ifzq.gtimg.cn/appstock/app/fqkline/get?param='+id+','+periods[f]+',,,150,':
      'https://ifzq.gtimg.cn/appstock/app/kline/mkline?param='+id+','+periods[f]+(f==='1m'?',,320':',,150');
    return parseBars(await request(path,signal),s,f,id);
  }
  // Run at most one request per job, schedule from completion, dispose late results.
  function poll(fn,ms,send){
    let dead=false,controller,timer,delay=ms;
    async function run(){
      if(dead)return;
      controller=new AbortController();
      try{
        const v=await fn(controller.signal);
        if(!dead)send(v,null);
        delay=ms;
      }catch(e){
        if(!dead)send(null,e);
        delay=Math.min(180000,delay*2);
      }
      if(!dead)timer=setTimeout(run,delay);
    }
    run();
    return ()=>{dead=true;controller?.abort();clearTimeout(timer)};
  }
  function packet({stream,data},watch,target,now=Date.now()){
    const [prefix,type]=stream.split('@'),s=prefix.toUpperCase();
    if(!watch.includes(s)||!data)return;
    if(type==='depth5'&&s===target){
      const valid=(a,dir)=>Array.isArray(a)&&a.length===5&&a.every(([p,v],i)=>isPrice(p)&&isPrice(v)&&(!i||dir*(+p-a[i-1][0])>0));
      if(!valid(data.bids,-1)||!valid(data.asks,1)||+data.bids[0][0]>=+data.asks[0][0]||!Number.isSafeInteger(data.lastUpdateId))return;
      return {s,kind:'book',value:{bids:data.bids.map(x=>x.map(Number)),asks:data.asks.map(x=>x.map(Number)),seq:data.lastUpdateId,t:now}};
    }
    if(data.s!==s||!Number.isSafeInteger(data.E)||data.E>now+5000||data.E<now-15000)return;
    if(type==='miniTicker'&&isPrice(data.c)&&isPrice(data.o))
      return {s,kind:'quote',value:{price:+data.c,prev:+data.o,t:data.E,source:'Binance'}};
    if(type==='trade'&&s===target&&isPrice(data.p)&&isPrice(data.q)&&typeof data.m==='boolean'&&Number.isSafeInteger(data.t)&&Number.isSafeInteger(data.T)&&data.T<=now+5000&&data.T>=now-20000)
      return {s,kind:'trade',value:{price:+data.p,qty:+data.q,t:data.T,seq:data.t,buy:!data.m}};
  }
  function socketURL(watch,target){
    const topics=watch.map(s=>s.toLowerCase()+'@miniTicker');
    if(target)topics.push(target.toLowerCase()+'@depth5',target.toLowerCase()+'@trade');
    return 'wss://data-stream.binance.vision:443/stream?streams='+topics.join('/');
  }
  function subscribe(watch,target,send){
    let ws,retry,watchdog,closed=false,delay=1500;
    function clear(){
      clearTimeout(watchdog);
      if(ws){ws.onclose=ws.onerror=ws.onmessage=null;ws.close();ws=null}
    }
    function lost(){
      clear();if(closed)return;
      send({kind:'lost'});
      retry=setTimeout(start,delay);delay=Math.min(delay*2,45000);
    }
    function start(){
      if(closed)return;
      try{
        ws=new WebSocket(socketURL(watch,target));
        const reset=()=>{clearTimeout(watchdog);watchdog=setTimeout(lost,20000)};
        reset();
        ws.onclose=ws.onerror=lost;
        ws.onmessage=e=>{
          let x;
          try{x=packet(JSON.parse(e.data),watch,target)}catch{return}
          if(x){delay=1500;reset();send(x)}
        };
      }catch{lost()}
    }
    start();
    return ()=>{closed=true;clearTimeout(retry);clear()};
  }
  return {cn,us,hk,crypto,ref,frames,session,health,parseQuotes,parseBars,quotes,stocks,localTime,poll,packet,socketURL,subscribe};
})();
