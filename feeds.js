/* KLineAtlas · normalized market data. No credentials in this file. */
'use strict';
globalThis.AtlasFeed = (() => {
  const frames = {'1m':60000,'5m':300000,'15m':900000,'30m':1800000,'1h':3600000,
    '4h':14400000,'1d':86400000,'1w':604800000,'1M':null};
  function next(t,frame) {
    if (!Object.hasOwn(frames,frame)) throw Error('未知周期');
    if (frame !== '1M') return t + frames[frame];
    const d=new Date(t);
    return Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+1,1);
  }
  function check(b) {
    if (!Number.isSafeInteger(b.t) || b.t<=0 || b.t>8640000000000000 ||
        ![b.o,b.h,b.l,b.c].every(n=>Number.isFinite(n)&&n>0) ||
        b.l>Math.min(b.o,b.c) || b.h<Math.max(b.o,b.c) ||
        (b.v!==null && (!Number.isFinite(b.v)||b.v<0)) || typeof b.closed!=='boolean')
      throw Error('价格、时间或成交量不合法');
    return b;
  }
  function series(rows, frame, continuous=false) {
    if (!Array.isArray(rows)||!rows.length) throw Error('没有可显示的 K 线');
    rows.forEach((b,i)=>{
      check(b);
      if (i && rows[i-1].t>=b.t) throw Error('时间重复或顺序错误');
      if (i && continuous && next(rows[i-1].t,frame)!==b.t) throw Error('行情有缺口，暂停确认');
      if (!b.closed && i!==rows.length-1) throw Error('中间柱未确认');
    });
    return rows;
  }
  function parseCSV(text) {
    const lines=text.trim().replace(/^\uFEFF/,'').split(/\r?\n/);
    if (lines.length>5001) throw Error('每次最多导入 5000 根');
    const header=lines.shift().toLowerCase().replace(/\s/g,'');
    if (!/^time,open,high,low,close(,volume)?$/.test(header))
      throw Error('表头需为 time,open,high,low,close,volume（量可省略）');
    return series(lines.map((line,i)=>{
      try {
        const cells=line.split(',').map(x=>x.trim());
        if (cells.length!==header.split(',').length) throw Error();
        const [time,o,h,l,c,v]=cells;
        if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d{1,3})?)?(?:Z|[+-]\d\d:\d\d)$/.test(time)
            && !/^\d{13}$/.test(time)) throw Error();
        const t=time.length===13?Number(time):Date.parse(time);
        if (!Number.isFinite(t)||t>Date.now()) throw Error();
        return check({t,o:+o,h:+h,l:+l,c:+c,v:v?+v:null,closed:true});
      } catch { throw Error('请检查 CSV 第 '+(i+2)+' 行，时间需要含时区'); }
    }));
  }
  // Only use quote turnover when it is consistent with the bar, allowing rounding.
  function withTurnover(b,raw){
    const q=Number(raw);
    if(b.v>0&&Number.isFinite(q)&&q>0&&q>=b.l*b.v*.99999&&q<=b.h*b.v*1.00001)b.turnover=q;
    return b;
  }
  // Reject missing fields before numeric conversion: null, false and [] all coerce to 0.
  function decimal(value) {
    if (typeof value==='number') return value;
    if (typeof value!=='string'||!/^\d+(?:\.\d+)?$/.test(value))
      throw Error('币安价格或成交量无效');
    const n=Number(value);
    if (n===0&&/[1-9]/.test(value)) throw Error('币安价格或成交量无效');
    return n;
  }
  function binanceBar(t,o,h,l,c,v,closed) {
    return check({t,o:decimal(o),h:decimal(h),l:decimal(l),c:decimal(c),v:decimal(v),closed});
  }
  function history(raw,frame,now=Date.now()) {
    if (!Array.isArray(raw)) throw Error('历史数据不可用');
    return series(raw.map(a=>{
      if (!Array.isArray(a)) throw Error('历史数据不可用');
      const [t,o,h,l,c,v,end]=a;
      if (end+1!==next(t,frame)) throw Error('K 线周期不符');
      return withTurnover(binanceBar(t,o,h,l,c,v,end<now-1000),a[7]);
    }),frame,true);
  }
  function update(rows,msg,pair,frame) {
    const k=msg.k;
    if (msg.e!=='kline'||msg.s!==pair||k?.i!==frame||k.s!==pair||
        !Number.isSafeInteger(msg.E)||k.T+1!==next(k.t,frame)) throw Error('推送标的或周期不符');
    const b=withTurnover(binanceBar(k.t,k.o,k.h,k.l,k.c,k.v,k.x),k.q);
    const last=rows.at(-1);
    if (!last) throw Error('缺少初始历史');
    if (b.t<last.t || (b.t===last.t && (last.closed || b.v<last.v))) return rows;
    if (b.t===last.t) return [...rows.slice(0,-1),b];
    if (b.t!==next(last.t,frame) || !last.closed) throw Error('行情有缺口，正在回补');
    return [...rows,b].slice(-500);
  }
  async function json(url,signal) {
    const response=await fetch(url,{signal,cache:'no-store',credentials:'omit',referrerPolicy:'no-referrer'});
    if (response.status===503&&url.startsWith('./api/'))throw Error('请配置本机账户和依赖，详见仓库运行说明');
    if (response.status===502&&url.startsWith('./api/'))throw Error('上游行情不可用，请核对权限、代码与网络');
    if (!response.ok) throw Error(response.status===429?'数据源限频，请稍后重试':'行情请求失败（'+response.status+'）');
    if (!response.headers.get('content-type')?.includes('json')) throw Error('此版本未连接本地行情服务');
    return response.json();
  }
  async function timed(url,signal) {
    const c=new AbortController(), cancel=()=>c.abort(), timer=setTimeout(cancel,18000);
    if (signal?.aborted) cancel();
    signal?.addEventListener('abort',cancel,{once:true});
    try{return await json(url,c.signal)}
    finally{clearTimeout(timer);signal?.removeEventListener('abort',cancel)}
  }
  async function bars(pair,frame,signal) {
    if (!/^[A-Z0-9]{2,14}USDT$/.test(pair)||!Object.hasOwn(frames,frame)) throw Error('无效交易对');
    const url='https://data-api.binance.vision/api/v3/klines?symbol='+pair+'&interval='+frame+'&limit=500';
    const rows=history(await timed(url,signal),frame);
    if (Date.now()-next(rows.at(-1).t,frame)>15000) throw Error('历史数据尚未追上当前时刻');
    return rows;
  }
  function snapshot(data,now=Date.now()){
    const t=Date.parse(data.updatedAt);
    if(data.symbol!=='XAU'||!Number.isFinite(t)||!Number.isFinite(+data.price)||+data.price<=0||t>now+5000)
      throw Error('黄金报价或时间无效');
    return {t,price:+data.price,stale:now-t>60000};
  }
  let quote=null,requested=0;
  async function gold(){
    if(quote && Date.now()-requested<31000)return quote;
    requested=Date.now();
    quote=timed('https://api.gold-api.com/price/XAU').then(x=>snapshot(x));
    return quote;
  }
  // Each subscription owns its timers and cancellation. Recover via REST, never fill missing bars.
  function connect(pair,frame,send) {
    let generation=0,timer,socket,controller,watch,backoff=1000,closed=false;
    function clear(){
      clearTimeout(timer);clearTimeout(watch);controller?.abort();
      if(socket){socket.onclose=socket.onmessage=socket.onerror=null;socket.close();socket=null}
    }
    function retry(id,reason){
      if(id!==generation||closed)return;
      generation++;clear();
      const delay=backoff+Math.random()*400;
      send({state:'paused',note:reason});
      backoff=Math.min(30000,backoff*2);
      timer=setTimeout(load,delay);
    }
    async function load(){
      if(closed)return;
      const id=++generation;
      controller=new AbortController();
      send({state:'loading',note:'请求历史数据'});
      try{
        let rows=await bars(pair,frame,controller.signal),lastEvent=0;
        if(id!==generation||closed)return;
        send({state:'history',rows,note:'已取历史，等待推送'});
        const reset=()=>{clearTimeout(watch);watch=setTimeout(()=>retry(id,'推送中断，重新核对历史'),16000)};
        socket=new WebSocket('wss://data-stream.binance.vision:443/ws/'+pair.toLowerCase()+'@kline_'+frame);
        reset();
        socket.onclose=()=>retry(id,'连接已断开');
        socket.onerror=()=>retry(id,'无法接收推送');
        socket.onmessage=e=>{
          if(closed||generation!==id)return;
          try{
            const msg=JSON.parse(e.data),lag=Date.now()-msg.E;
            if(lag>15000||lag < -5000)throw Error('数据过期或本机时钟偏差');
            if(msg.E<=lastEvent)return;
            rows=update(rows,msg,pair,frame);lastEvent=msg.E;
            backoff=1000;reset();
            send({state:'stream',rows,lag,at:lastEvent,note:'行情推送'});
          }catch(err){retry(id,err.message)}
        };
      }catch(err){retry(id,err.message)}
    }
    load();
    return ()=>{closed=true;generation++;clear()};
  }
  async function privateBars(symbol,frame,signal) {
    const a=await timed('./api/bars?'+new URLSearchParams({symbol,frame}),signal);
    if (a.symbol!==symbol||a.frame!==frame) throw Error('响应不匹配');
    return {...a,rows:series(a.rows,frame)};
  }
  return {next,series,parseCSV,binanceBar,history,update,bars,snapshot,gold,connect,privateBars};
})();
