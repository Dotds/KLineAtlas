"use strict";
(() => {
  const $=id=>document.getElementById(id), E=TEngine;
  const token=document.querySelector('meta[name="atlas-session"]').content;
  const local=location.origin==='http://127.0.0.1:8741' && /^[0-9a-f]{48}$/.test(token);
  const chart=TChart($("chart"),$("ohlc"));
  const symbol=id=>id.replace(/-USDT-SWAP$/,'');
  const time=(t,day=false,sec=false)=>new Date(t+28800000).toISOString().slice(day?5:11,sec?19:16).replace('T',' ');
  const number=(n,d=2)=>Number(n).toLocaleString('en-US',{minimumFractionDigits:d,maximumFractionDigits:d});
  const signed=n=>(n>0?'+':'')+number(n);
  const pnl=n=>'<span class="pnl '+(n<0?'down':'up')+'">'+signed(n)+'</span>';
  const pair=(a,b,cls="")=>'<div class="pairs"><span class="'+cls+'">'+a+'</span><strong>'+b+'</strong></div>';
  const condition=(pass,t)=>'<div class="condition '+(pass?'met':'')+'"><i>'+(pass?'✓':'')+'</i>'+t+'</div>';
  const on=(parent,key,val)=>$(parent).querySelectorAll("button").forEach(b=>b.setAttribute("aria-pressed",String(b.dataset[key]===val)));
  const safe=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
  const empty=msg=>'<div class="empty">'+safe(msg)+'</div>';
  let cfg={...E.defaults},chime=false,ctx=null,frame='15m',filter=local?'loss':'all',selected='',inspectTime=0;
  let items=[],accountTime=0,excluded=0,acctError='',busy=false,controller,epoch=0,lastRun=0,nextRun=0;
  let manual=null,hideToast,seen=new Map(),snap=new Map();
  const records=new Map();
  const interval=()=>({'5m':300000,'15m':900000,'1H':3600000,'4H':14400000})[frame];
  const isAlert=a=>a?.kind==="sell"||a?.kind==="buy";
  const status=a=>({sell:"减仓观察",buy:"接回观察",pause:"暂停",invalid:"已失效"})[a.kind]||'观察中';
  const accountOK=()=>!acctError && (!local || (Date.now()-accountTime<65000 && Date.now()>=accountTime-2000));
  const missing=()=>local&&(!accountTime||!accountOK());
  const valid=d=>!document.hidden && navigator.onLine && accountOK() && E.fresh(d);
  const state=id=>{const d=snap.get(id);return d?.analysis&&valid(d)?d.analysis:null};
  const find=()=>items.find(x=>x.instId===selected);
  const visible=()=>items.filter(p=>filter==='all'||(filter==='loss'?p.pnl<0:isAlert(state(p.instId))));
  function alertText(s){$('alert').hidden=!s;$('alert').textContent=s}
  function toast(s){
    clearTimeout(hideToast);$('toast').textContent=s;$('toast').hidden=false;
    hideToast=setTimeout(()=>$('toast').hidden=true,6800);
  }
  function tone(){
    if(!ctx||document.hidden||!chime)return;
    const osc=ctx.createOscillator(),g=ctx.createGain();
    osc.frequency.value=740;osc.connect(g);g.connect(ctx.destination);
    g.gain.setValueAtTime(.04,ctx.currentTime);g.gain.exponentialRampToValueAtTime(.0001,ctx.currentTime+.18);
    osc.start();osc.stop(ctx.currentTime+.2);
  }
  function recompute(id,d,notify=false){
    const key=id+'/'+frame, record=records.get(id);
    d.analysis=E.analyse(d,cfg,record);
    const a=d.analysis, prev=seen.get(key);
    if(notify && valid(d)){
      if(prev && a.asOf===prev+d.step && isAlert(a) && (filter!=='loss'||items.some(p=>p.instId===id&&p.pnl<0))){
        toast(symbol(id)+' · '+frame+'　'+a.title+'　'+time(a.asOf)+' 收盘');tone();
      }
      seen.set(key,a.asOf);
    }
  }
  function list(){
    const subset=visible();
    if(!subset.some(p=>p.instId===selected)){
      selected=subset[0]?.instId||'';inspectTime=0;
    }
    const counts=[items.filter(x=>x.pnl<0).length,items.length,items.filter(x=>isAlert(state(x.instId))).length];
    $('filters').querySelectorAll('button').forEach((b,i)=>b.textContent=['浮亏','全部','有提示'][i]+' '+counts[i]);
    on('filters','filter',filter);
    const n=items.filter(x=>state(x.instId)).length;
    $('scan').textContent=acctError?'持仓未同步':items.length?'已核对 '+n+' / '+items.length+(busy?' · 扫描中':''):(busy?'加载中':'暂无合约');
    const tip=busy?'正在核对…':acctError?'持仓读取失败，未判断是否空仓。':!items.length?'没有适用的永续多仓':filter==='signal'?'尚无符合条件的信号':filter==='loss'?'暂无浮亏多仓':'暂无适用的持仓';
    $('positions').innerHTML=subset.map(p=>{
      const id=p.instId,a=state(id),record=records.has(id);
      const note=a?status(a):snap.get(id)?.error?'行情异常':busy?'核对中':'暂停';
      return '<button class="stock" data-id="'+id+'" aria-current="'+(id===selected)+'"><span class="line"><span class="row"><strong>'+symbol(id)+'</strong>'+
        (p.lever?'<span class="lever">'+p.lever+'×</span>':'')+'</span>'+(local?pnl(p.pnl):'')+'</span><span class="line"><span class="dot '+(a?.kind||'error')+'">'+note+'</span><span>'+
        (record?'已记录 · '+records.get(id).frame:local?p.contracts+' 张':'永续')+'</span></span></button>';
    }).join('')||empty(tip);
    $('mobileList').innerHTML=subset.map(p=>'<option value="'+p.instId+'">'+symbol(p.instId)+'　'+(local?signed(p.pnl)+' U　':'')+(state(p.instId)?status(state(p.instId)):'待核对')+'</option>').join('')||'<option value="">'+tip+'</option>';
    $('mobileList').value=selected;
    $('portfolioTime').textContent=local?(accountTime?'持仓 '+time(accountTime,false,true)+' · 仅多仓'+(excluded?' · 另 '+excluded+' 笔不适用':''):'OKX · USDT 永续多仓'):'公开合约 · 未接持仓';
  }
  function render(){
    list();
    const item=find(),d=snap.get(selected),a=state(selected),mark=records.get(selected);
    const isOK=!busy&&navigator.onLine&&!document.hidden&&accountOK()&&items.length&&items.every(x=>state(x.instId));
    $('connection').setAttribute('aria-busy',String(busy));
    $('connection').className='sync '+(isOK?'ok':busy?'':'bad');
    $('connection').textContent=!navigator.onLine?'离线 · 暂停':busy?'正在刷新':missing()?'持仓未同步':!items.length?'无适用持仓':isOK?'已更新 '+time(lastRun,false,true):'部分数据待核';
    if(missing())$('filters').querySelectorAll('button').forEach((b,i)=>b.textContent=['浮亏','全部','有提示'][i]+' —');
    $('name').textContent=item?symbol(selected):'做 T 信号';
    $('badge').hidden=!(local&&item);
    if(item)$('badge').textContent=(item.mode==='isolated'?'逐仓':'全仓')+'多'+(item.lever?' · '+item.lever+'×':'');
    $('product').textContent=(item?'OKX · '+selected:'OKX · USDT 永续');
    const pretty=n=>Number(n.toPrecision(8)).toString();
    $('meta').innerHTML=item&&local?'<span>均价 <b>'+pretty(item.avg)+'</b></span><span>标记 <b>'+pretty(item.mark)+'</b></span><span>持仓 <b>'+item.contracts+' 张</b></span><span>浮盈亏 '+pnl(item.pnl)+' U</span>':'<span>OKX 合约 K 线 · 仅收盘确认</span>';
    $('record').disabled=!a;
    $('clear').hidden=!mark;
    $('record').textContent=mark?'记录已接回 · 结束本轮':'记录已减仓';
    $('recordHint').textContent=mark?'已记录 '+mark.price+' · '+mark.frame+' · '+time(mark.at,true)+'。仅本页有效。':'仅记录你已完成的操作，本页不会下单。';
    if(!a){
      const reason=acctError||(!navigator.onLine?'网络断开，提示暂停':document.hidden?'后台暂停':accountTime&&!accountOK()?'持仓快照已过期，正在重新核对。':!item?
        (busy?'正在读取合约…':filter==='signal'?'当前没有确认提示，切换到全部查看形态。':filter==='loss'?'暂无浮亏多仓，可切换到全部。':'暂无可核对的 USDT 永续多仓。'):
        d?.error||(d?'等待新收盘确认或刷新行情':'正在获取 OKX K 线…'));
      $('chartMode').hidden=true;$('latest').disabled=true;
      $('last').textContent='—';$('priceType').textContent='成交价';
      $('signal').innerHTML=empty(reason);$('detail').replaceChildren();$('confirmed').textContent='未确认';
      $('history').innerHTML=empty('等待有效行情');$('historyHint').textContent='已收盘 · 非成交记录';
      chart.clear();$('chart').innerHTML=empty(reason);return;
    }
    const p=a.p,price=v=>v.toFixed(d.precision);
    const inspect=a.events.find(x=>x.t===inspectTime);
    if(!inspect)inspectTime=0;
    const last=d.rows.at(-1);
    $('record').disabled=!!inspect||busy;
    if(busy)$('recordHint').textContent='正在同步持仓和行情，完成后可记录。';
    if(inspect)$('recordHint').textContent='正在回看历史形态。点「最新」后才能记录。';
    $('last').textContent=price(last.c);$('last').className=last.c>=last.o?'up':'down';
    $('priceType').textContent=last.closed?'收盘价':'最新价';
    $('confirmed').textContent=time(d.asOf,true)+' 收盘';
    $('latest').disabled=!inspect;
    $('latest').textContent=inspect?'回最新':'最新';
    $('chartMode').hidden=!inspect;
    if(inspect)$('chartMode').textContent='历史回看 · '+time(inspect.t+d.step,true)+' 收盘 · '+inspect.label+'　｜　仓位与本轮信号仍为最新';
    $('historyHint').textContent=inspect?'回看 '+time(inspect.t+d.step,true)+' · 右侧为最新信号':'已收盘 · 非成交记录';
    chart.show({data:d,analysis:a,price,inspect});
    $('history').innerHTML=a.events.slice(-3).reverse().map(e=>{
      const top=e.kind==='upper';
      return '<button data-time="'+e.t+'" class="event '+(inspect===e?'active':'')+'" title="回看这根收盘柱"><span class="row '+(top?'orangeText':'blueText')+'">'+
        (top?'▼':'▲')+' <b>'+e.label+'</b></span><small>'+time(e.t+d.step,true)+'</small><small>收 '+price(e.c)+'</small></button>';
    }).join('')||empty('本段行情未出现符合条件的影线反转。');
    $('signal').innerHTML='<div class="steps">'+(mark?'已记录减仓':'<b>01 等待减仓</b>')+'<i></i>'+(mark?'<b>02 等待接回</b>':'02 等待接回')+'</div>'+
      '<div class="signalBox '+a.kind+'"><div class="signalTitle"><svg><use href="#'+(isAlert(a)?'pulse':'watch')+'"/></svg>'+a.title+'</div><p>'+a.reason+'</p></div>';
    const trigger=mark?p.kind==='lower'&&p.t>=mark.at:p.kind==='upper';
    const loc=Math.max(0,Math.min(100,100*(p.c-p.low)/(p.high-p.low||1)));
    const limit=Math.floor(a.cost.maxBuy*10**d.precision)/10**d.precision;
    const minSell=p.lower*(1+a.cost.rate)/(1-a.cost.rate-cfg.min/100);
    const liveWarning=!last.closed&&isAlert(a)&&
      (last.c<p.low || last.c>p.high || (mark && (last.c<mark.low || last.c>mark.high)) ||
       (mark?last.c>a.cost.maxBuy:last.c<minSell));
    if(liveWarning)$('signal').insertAdjacentHTML('beforeend','<p class="warning">未收盘价已超出区间或成本门槛，勿照搬上一根收盘提示。</p>');
    const info=mark?'已减均价 '+mark.price+' · 原区间 '+price(mark.low)+' – '+price(mark.high):'收盘越过 '+price(p.high)+' 或跌破 '+price(p.low)+'，本区间失效。';
    const same=mark&&mark.frame!==frame;
    $('detail').innerHTML='<div class="shape"><h3>'+p.label+' · 收 '+price(p.c)+'</h3>'+
      (a.reason!==p.why?'<p>'+p.why+'</p>':'')+'</div><div class="levels">'+
      pair('压力',price(p.upper)+' – '+price(p.high),'orangeText')+
      '<div class="track" title="确认收盘价在区间中的位置"><b style="left:'+loc+'%"></b></div>'+
      pair('支撑',price(p.low)+' – '+price(p.lower),'blueText')+'</div>'+
      (same?'<p class="fine">记录绑定 '+mark.frame+'，请切回该周期核对。</p>':
      a.kind==='invalid'?'':
      '<h3>确认条件</h3>'+condition(trigger,mark?'记录后完整 K 线下影收复':'压力区上影受阻')+
      condition(a.net>=cfg.min,'扣费后净价差 ≥ '+cfg.min+'%')+
      pair(mark?'按收盘价估算净价差':'至支撑上沿净空间',signed(a.net)+'%')+
      (mark?pair('接回价上限估算',price(limit)):
        pair('减仓成本门槛',price(Math.ceil(minSell*10**d.precision)/10**d.precision)))+
      (isAlert(a)?'<p class="fine">只按确认价判断。实际报价若越过成本门槛，请重新核对。</p>':'')+
      '<p class="fine">单边手续费 '+cfg.fee+'% · 滑点 '+cfg.slip+'%</p>')+
      '<p class="risk">'+info+(mark&&!same?'。越界或超过 16 根收盘柱失效。':'')+'</p>';
  }
  async function request(path,signal){
    const r=await fetch('/t-api/'+path,{method:'POST',credentials:'omit',redirect:'error',cache:'no-store',
      headers:{'X-Atlas':token},signal:AbortSignal.any([signal,AbortSignal.timeout(18000)])});
    const body=await r.json();
    if(!r.ok)throw Error(body.error||'本机接口不可用');
    return body;
  }
  function suspend(){
    ++epoch;controller?.abort();busy=false;seen.clear();snap.clear();
    if($('entry').open)$('entry').close();$('toast').hidden=true;
    render();
  }
  async function candles(id,period,signal){
    const fetchPage=()=>local?request('candles?id='+encodeURIComponent(id)+'&frame='+period,signal):
      TMarket.fetchBars(id,period,{signal});
    try{return await fetchPage()}catch(e){
      if(signal.aborted||!['无法连接 OKX 公共行情','行情请求超时，请重试'].includes(e.message))throw e;
      // Never show an old decision while retrying, or retry malformed data.
      snap.set(id,{error:'行情暂断，正在重试'});render();
      await new Promise(resolve=>setTimeout(resolve,600));
      if(signal.aborted)throw e;
      return fetchPage();
    }
  }
  async function sync(reset=false,frameOnly=false){
    if(document.hidden||!navigator.onLine){suspend();return}
    controller?.abort();controller=new AbortController();
    const signal=controller.signal,seq=++epoch;
    if(reset){snap.clear();seen.clear();inspectTime=0}
    busy=true;render();
    try{
      // Rapid period switches need a new candle set, not another private API call.
      const recent=frameOnly && accountOK() && Date.now()-accountTime<20000;
      if(local&&!recent){
        const portfolio=await request('positions',signal);
        if(seq!==epoch)return;
        if(!Array.isArray(portfolio.items)||!Number.isFinite(portfolio.time)||Date.now()-portfolio.time>60000)
          throw Error('持仓数据失效');
        items=portfolio.items.sort((a,b)=>a.pnl-b.pnl);
        excluded=portfolio.excluded;
        accountTime=portfolio.time;
        for(const id of new Set([...snap.keys(),...records.keys(),...seen.keys()].map(s=>s.split('/')[0]))){
          if(!items.some(x=>x.instId===id)){
            records.delete(id);snap.delete(id);seen.delete(id+'/'+frame);
          }
        }
      }
      acctError='';alertText(local?'':'静态模式仅提供公开 K 线。查看持仓请使用本机版「启动烛图做T.command」。');
      render();
      const work=items.map(x=>x.instId);
      if(work.includes(selected))work.unshift(...work.splice(work.indexOf(selected),1));
      const worker=async()=>{
        while(work.length && seq===epoch){
          const id=work.shift(),selectedFrame=frame;
          try{
            const data=await candles(id,selectedFrame,signal);
            if(seq!==epoch||frame!==selectedFrame)return;
            data.fetched=Date.now();
            recompute(id,data,true);
            snap.set(id,data);
          }catch(e){
            if(seq!==epoch)return;
            snap.set(id,{error:/^[\u4e00-\u9fa5 A-Z，0-9]{1,54}$/.test(e.message)?e.message:'行情读取失败，请刷新重试'});
            seen.delete(id+'/'+frame);
          }
          if(id===selected||!selected||filter==='signal')render();else list();
        }
      };
      await Promise.all(Array.from({length:4},worker));
    }catch{
      if(seq!==epoch)return;
      items=[];snap.clear();seen.clear();accountTime=0;
      acctError='只读持仓未同步，已暂停提示。12 秒后自动重试，也可手动刷新。';
      alertText(acctError);
    }finally{
      if(seq===epoch){
        busy=false;lastRun=Date.now();
        const step=interval(),due=(Math.floor(lastRun/step)+1)*step+1800;
        nextRun=Math.min(lastRun+(acctError?12000:30000),due);
        if(local && accountOK() && accountTime)nextRun=Math.min(nextRun,Math.max(lastRun+1500,accountTime+32000));
        if(items.some(x=>!valid(snap.get(x.instId))))nextRun=Math.min(nextRun,lastRun+7500);
        render();
      }
    }
  }
  function select(id){if(!id)return;selected=id;inspectTime=0;render()}
  $('filters').onclick=e=>{if(e.target.dataset.filter){filter=e.target.dataset.filter;inspectTime=0;render()}};
  $('positions').onclick=e=>select(e.target.closest('[data-id]')?.dataset.id);
  $('mobileList').onchange=e=>select(e.target.value);
  $('frames').onclick=e=>{
    if(!e.target.dataset.frame||frame===e.target.dataset.frame)return;
    frame=e.target.dataset.frame;on('frames','frame',frame);sync(true,true);
  };
  $('history').onclick=e=>{const b=e.target.closest('[data-time]');if(!b)return;inspectTime=Number(b.dataset.time);render()};
  $('latest').onclick=()=>{inspectTime=0;render()};
  $('less').onclick=()=>chart.zoom(.8);$('more').onclick=()=>chart.zoom(1.25);
  $('reload').onclick=()=>sync();
  document.querySelectorAll('button[data-close]').forEach(b=>b.onclick=()=>b.closest('dialog').close());
  $('help').onclick=()=>$('guide').showModal();
  $('options').onclick=()=>{
    const f=$('costForm').elements;
    for(const k of Object.keys(cfg)) f[k].value=cfg[k];
    f.chime.checked=chime;$('settings').showModal();
  };
  $('costForm').onsubmit=e=>{
    e.preventDefault();const f=e.target.elements;
    const updated={fee:+f.fee.value,slip:+f.slip.value,min:+f.min.value};
    E.thresholds(1,updated);cfg=updated;
    chime=f.chime.checked;
    if(chime){try{ctx??=new AudioContext();ctx.resume();tone()}catch{chime=false;toast('浏览器不支持提示音')}}
    for(const [id,d] of snap)if(d.rows)recompute(id,d);
    $('settings').close();render();
  };
  function edit(action){
    const a=state(selected), id=selected;
    if((!a||inspectTime||busy)&&action!=='clear')return;
    const save=action==='create';
    manual={action,id,frame,asOf:a?.asOf};
    $('entryTitle').textContent=(save?'记录已减仓':action==='clear'?'撤销本轮记录':'已接回，结束本轮')+' · '+symbol(id);
    $('entryText').textContent=save?'仅在你已自行减仓后填写，按当前 '+frame+' 区间跟踪。从保存后的完整 K 线开始核对。':'这将清除当前合约的本轮记录，重新等待减仓形态。';
    $('fillLabel').hidden=!save;
    const input=$('recordForm').elements.price;
    input.value='';input.disabled=!save;input.setCustomValidity('');
    input.oninput=()=>input.setCustomValidity('');
    $('saveEntry').textContent=save?'保存记录':'确认清除';$('entry').showModal();
  }
  $('record').onclick=()=>edit(records.has(selected)?'finish':'create');
  $('clear').onclick=()=>edit('clear');
  $('recordForm').onsubmit=e=>{
    e.preventDefault();
    const {action,id,asOf}=manual,a=state(id);
    if(id!==selected || manual.frame!==frame || (action!=='clear'&&(busy||!a||a.asOf!==asOf))){
      $('entry').close();toast('数据已变化，请重新核对合约和收盘价。');return;
    }
    if(action==='create'){
      const input=e.target.elements.price,price=Number(input.value);
      if(!Number.isFinite(price)||price<=0||price<a.p.c/10||price>a.p.c*10||!(a.p.high>a.p.low)){
        input.setCustomValidity('请核对实际成交价、价格单位和当前区间');input.reportValidity();return;
      }
      records.set(id,{price,at:Date.now(),step:a.step,frame,high:a.p.high,low:a.p.low});
    }else records.delete(id);
    if(snap.get(id)?.rows)recompute(id,snap.get(id));
    $('entry').close();
    if(filter==='signal'){filter='all';inspectTime=0}
    render();toast(action==='create'?'已记录减仓价，未提交订单。':'本轮记录已清除。');
  };
  document.addEventListener('visibilitychange',()=>document.hidden?suspend():sync(true));
  window.addEventListener('offline',suspend);window.addEventListener('online',()=>sync(true));
  window.addEventListener('pageshow',e=>{if(e.persisted)sync(true)});
  window.addEventListener('pagehide',suspend);
  setInterval(()=>{
    if(document.hidden||!navigator.onLine)return;
    const now=Date.now();
    if(!busy&&now>=nextRun){sync();return}
    if((accountTime&&!accountOK())||[...snap.values()].some(d=>d.analysis&&!E.fresh(d,now)))render();
  },1000);
  if(!local){
    $('portfolioTitle').textContent='公开行情';$('unit').textContent='OKX';
    $('filters').querySelector('button').hidden=true;
    document.querySelector('.readonly').textContent='公开';
    items=['BTC','ETH','SOL','XAU','NVDA'].map(x=>({instId:x+'-USDT-SWAP'}));
  }
  if(new URLSearchParams(location.search).get('from')==='8740'&&local)$('desk').href='http://127.0.0.1:8740/';
  on('frames','frame',frame);sync(true);
})();
