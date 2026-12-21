'use strict';
const M=AtlasMarket,P=AtlasPerps;
const streamed=s=>P.has(s);
const instrument=i=>assets[i][0]+(P.has(symbols[i])?' 永续':'');
const formatters=new Map();
function priceFor(s,n){
  if(!P.has(s))return AtlasChart.fmt(n);
  if(!formatters.has(s)){
    const [coefficient,exponent]=P.tick(s).toExponential().split('e');
    const digits=Math.max(2,(coefficient.split('.')[1]||'').length-Number(exponent));
    formatters.set(s,new Intl.NumberFormat('en-US',{minimumFractionDigits:digits,maximumFractionDigits:digits}));
  }
  return formatters.get(s).format(n);
}
// Streaming updates replace the open candle but share the immutable prefix.
const computed=new WeakMap();
function analyseBars(data,s){
  const end=data.findLast(b=>b.closed),step=P.tick(s);
  if(!end)return AtlasEngine.analyse(data,step);
  const cached=computed.get(end);
  if(cached&&cached.first===data[0]&&cached.step===step)return cached.value;
  const value=AtlasEngine.analyse(data,step);
  computed.set(end,{first:data[0],step,value});
  return value;
}
const chartConnect=(s,frame,send)=>P.connect(s,frame,send);
let mark=null,futureKey='',cancelFuture=()=>{};
function contractStats(s){
  const el=$('contractStats');
  el.hidden=!following()||!P.has(s);
  if(el.hidden)return;
  const fresh=mark&&mark.s===s&&Date.now()-mark.t<10000;
  const rate=fresh&&mark.rate!=null?(mark.rate*100).toFixed(4)+'%':'—';
  const time=fresh&&mark.next&&mark.next>Date.now()?new Date(mark.next).toISOString().slice(11,16)+' UTC':'—';
  el.innerHTML=[['标记价格',fresh?priceFor(s,mark.price):'—'],['指数价格',fresh?priceFor(s,mark.index):'—'],['资金费率',rate],['下次结算',time]]
    .map(([k,v])=>`<span>${k}<b>${v}</b></span>`).join('');
}
let stockSource='web',pane='read',monitor=AtlasMonitor.create(),book=null,trades=[],bookTime=0;
let quoteKey='',refreshList=0,tapeTimer=0,highlights={},tickets={},cancelQuotes=()=>{};
let alerts=[],targets={},rules={levels:true,events:true},bellTimer,unread=0;
let layout=4,panels=['BTC','SOXL','XAU','NVDA','PONS','MON'].map(k=>AtlasCatalog.symbols.indexOf(k+'USDT.P')),panelPeriod=3,panelStop=()=>{},panelCache=new Map();
try{
  const saved=JSON.parse(localStorage.getItem('atlas.monitor.v4'));
  if(saved){
    for(const [s,n] of Object.entries(saved.targets||{}))if(Number.isFinite(n)&&n>0)targets[s]=n;
    if(saved.rules)rules={levels:!!saved.rules.levels,events:!!saved.rules.events};
  }
}catch{}
function saveRules(){
  try{localStorage.setItem('atlas.monitor.v4',JSON.stringify({targets,rules}))}catch{}
}
function allowed(s,f){
  if(feed!=='market'||P.has(s))return true;
  const a=M.frames(s,stockSource);
  return !a||a.includes(f);
}
const following=()=>feed==='market'&&connection!=='frozen';
const cnSource=s=>stockSource==='ths'&&M.cn(s);
const stockLabel=s=>stockSource==='broker'?'长桥':cnSource(s)?'同花顺':'腾讯参考';
function toast(s,title,price,scope=''){
  const item={s,title,price,scope,t:Date.now()};
  alerts.unshift(item);alerts.length=Math.min(50,alerts.length);
  if(pane!=='alerts'||page)unread++;
  $('alertNum').textContent=unread||'';
  $('toast').textContent=s+'  ·  '+title+'   '+priceFor(s,price)+'  '+scope;
  $('toast').hidden=false;
  clearTimeout(bellTimer);bellTimer=setTimeout(()=>$('toast').hidden=true,5400);
  if(pane==='alerts')alertLog();
}
function alertLog(){
  const box=$('alertLog');
  if(!box)return;
  box.innerHTML=alerts.map(a=>`<div class="alertItem"><div class="between"><b>${a.s}</b><small>${new Date(a.t).toISOString().slice(11,19)}</small></div><p>${a.title} · ${priceFor(a.s,a.price)}</p><small>${a.scope}</small></div>`).join('')||'<p class="copy">暂时没有触发记录。</p>';
}
function alertForm(){
  const s=code();
  $('ruleForm').innerHTML=`<div class="sectionbar"><h2>到价提醒</h2><small>${isFile()?'离线':s}</small></div>
    <div class="priceRule"><input type="number" step="any" min="0" placeholder="输入目标价格" aria-label="目标价格" id="targetPrice" value="${targets[s]||''}" ${isFile()?'disabled':''}>
    <button class="bt solid" id="arm" ${isFile()?'disabled':''}>保存</button></div>
    <p id="armNote" class="small">${targets[s]&&!isFile()?'已设置 '+fmt(targets[s])+'，触发一次后移除。':'上穿或下穿时触发一次。'}</p>
    <button class="small" id="disarm" ${targets[s]&&!isFile()?'':'hidden'}>移除目标价</button>
    <div class="subtitle">当前图表预警</div>
    <label class="rule"><input type="checkbox" id="levels" ${rules.levels?'checked':''}>距有效支撑或压力区 0.3% 内</label>
    <label class="rule"><input type="checkbox" id="events" ${rules.events?'checked':''}>收盘确认突破、跌破与回测</label>
    <div class="disclaimer">${following()?'当前页面连接期间生效。':'连接行情后生效。'}只处理新变化，过期、盘外、断流或回放时暂停。关闭页面后停止提醒。</div>
    <div class="subtitle between">本次提醒 · UTC <button id="clearLog" class="small">清空</button></div><div id="alertLog"></div>`;
  alertLog();
}
function setPane(p){
  pane=p;
  $('intel').hidden=p!=='read';$('tape').hidden=p!=='book';$('ruleForm').hidden=p!=='alerts';
  document.querySelectorAll('[data-pane]').forEach(x=>x.classList.toggle('on',x.dataset.pane===p));
  if(p==='book')tape();
  if(p==='alerts'){unread=0;$('alertNum').textContent='';alertForm()}
}
// Price alerts run on every accepted event. Coalesce only the DOM writes.
let headerTimer=0,watchDirty=false,lastHealth=0;
function quoteChanged(s){
  watchDirty=true;
  if(s===code()&&!page&&!headerTimer)headerTimer=setTimeout(()=>{
    headerTimer=0;
    if(following()&&!page)paintPrice();
  },85);
}
function processQuote(s,v){
  if(!following())return;
  const old=tickets[s],now=Date.now();
  if(!v){
    if(s===code())monitor=AtlasMonitor.create();
    if(old)old.off=true;else tickets[s]={off:true,source:'无数据'};
    quoteChanged(s);return;
  }
  // miniTicker is a 24h summary, its event time can postdate the trade it describes.
  if(P.has(s)&&old?.price&&!old.off){
    if(v.prev&&!v.snapshot&&(v.t>=old.t||!old.prev))old.prev=v.prev;
    if(v.snapshot&&!old.snapshot&&now-old.t<=15000)return;
    if(old.trade&&!v.trade&&v.t-old.t<2000){quoteChanged(s);return}
  }
  if(old?.t>v.t&&(!old.snapshot||v.snapshot||old.t-v.t>1500))return;
  const ok=q=>q&&!q.snapshot&&['推送','快照'].includes(M.health(s,q,now));
  const dir=ok(old)&&ok(v)?AtlasMonitor.crossing(old.price,v.price,targets[s]):'';
  if(dir){
    toast(s,dir,v.price,v.source);
    delete targets[s];saveRules();
    if(pane==='alerts'&&s===code())alertForm();
  }
  if(old?.price&&old.price!==v.price)highlights[s]={at:now,tone:tone(v.price-old.price)};
  tickets[s]=v;quoteChanged(s);
}
function ageText(t){
  const sec=Math.floor((Date.now()-t)/1000);
  if(sec< -1)return '请核对时钟';
  if(sec<1)return '刚刚';
  return sec<60?sec+' 秒前':sec<3600?Math.floor(sec/60)+' 分钟前':sec<86400?Math.floor(sec/3600)+' 小时前':'超过 1 天';
}
function paintPrice(){
  const s=code(),q=tickets[s],state=M.health(s,q);
  contractStats(s);
  const issue=['中断','延迟','过期','时间异常'].includes(state);
  $('price').classList.toggle('oldQuote',issue);
  $('liveMeta').classList.toggle('warning',issue);
  if(q?.price){
    const d=q.prev?(q.price/q.prev-1)*100:null;
    const badge=issue?`<small class="oldBadge">${state} · 上次价</small>`:'';
    $('price').innerHTML=`<strong>${fmt(q.price)}</strong><span class="unit">${term()[3]}</span>${badge|| (d==null?'':`<b class="${tone(d)}">${pct(d)}</b><small>${streamed(s)?'24h':'较昨收'}</small>`)}`;
    const src=streamed(s)?'币安永续 · '+(q.trade?'聚合成交':q.snapshot?'24h 快照':'最新价'):q.source;
    const clock=new Date(q.t).toISOString().slice(11,19);
    $('liveMeta').textContent=src+' · '+state+' · '+clock+' UTC · '+ageText(q.t)+(cnSource(s)?'（批次）':streamed(s)?'':' · 可能延迟');
  }else{
    const missing=streamed(s)&&!P.available(s);
    $('liveMeta').textContent=missing?'该合约当前不可用':q?.off?'报价中断 · K 线独立更新':stockSource==='broker'&&!streamed(s)?'本机历史快照':'等待报价';
    if(streamed(s)){
      if(!count||missing||q?.off)$('price').innerHTML='<strong>—</strong>';
      else $('liveMeta').textContent='暂无独立报价 · 显示 K 线末值';
    }
  }
}
function showQuotes(){
  if(!following())return;
  if(page===3)panelPrices();
  if(page)return;
  renderList();watchDirty=false;lastHealth=Date.now();
  paintPrice();
  if(pane==='book')tape();
}
function flushQuotes(){
  if(!following()||page===1||page===2)return;
  const health=Date.now()-lastHealth>=1000;
  if(!watchDirty&&!health)return;
  if(page===3)panelPrices();
  else{
    refreshRows();
    if(health)paintPrice();
  }
  if(health)lastHealth=Date.now();
  watchDirty=false;
}
function tape(){
  const s=code(),q=tickets[s],perp=P.has(s),coin=streamed(s);
  const visible=following(),b=visible?(coin?book:q?.book):null;
  const fresh=b&&(coin?Date.now()-bookTime<8000:!q.off&&!['过期','时间异常','延迟'].includes(M.health(s,q)));
  const unit=perp?P.contracts.get(s).base:'手';
  const rowsFor=(a,sell)=>{
    const levels=a.map(([p,n],i)=>`<div class="lv ${sell?'sell':'buy'}" style="--w:${100*n/Math.max(...a.map(r=>r[1]))}%"><small>${sell?'卖':'买'}${i+1}</small><b>${fmt(p)}</b><span>${n.toLocaleString('en-US',{maximumFractionDigits:8})}</span></div>`);
    return (sell?levels.reverse():levels).join('');
  };
  const print=visible&&coin&&trades.length&&Date.now()-trades[0].t<20000;
  $('tape').innerHTML=`<div class="sectionbar"><h2>五档盘口</h2><span class="tag ${coin?'green':'orange'}">${!visible?'未连接':fresh?coin?'推送':M.health(s,q):'暂无'}</span></div>
    ${fresh?`<div class="between small"><span>档位　 ·　 价格</span><span>量 / ${unit}</span></div>${rowsFor(b.asks,true)}
      <div class="midline between"><b>价差 ${fmt(b.asks[0][0]-b.bids[0][0])}</b><small>${new Date(b.t).toISOString().slice(11,19)} UTC</small></div>${rowsFor(b.bids,false)}`:
      `<p class="disclaimer">${!visible?'重新连接后显示盘口。':coin?'正在等待有效的五档快照。':'该来源暂未提供有效五档。'}</p>`}
    <div class="subtitle between">${perp?'聚合成交':'逐笔成交'} <small>${coin?'数量 / '+unit:'仅支持永续'}</small></div>
    ${print?trades.slice(0,7).map(v=>`<div class="tickrow"><small>${new Date(v.t).toISOString().slice(11,19)}</small><b class="${v.buy?'up':'down'}">${v.buy?'↑':'↓'} ${fmt(v.price)}</b><span>${v.qty}</span></div>`).join(''):'<p class="small">暂无成交记录</p>'}
    <p class="small micro">${perp?'UTC · 币安聚合成交，箭头表示主动成交方向。':'网页快照可能延迟。没有有效数据时不填充盘口。'}</p>`;
}
function stopQuotes(){
  clearTimeout(headerTimer);headerTimer=0;cancelQuotes();cancelFuture();cancelFuture=()=>{};futureKey='';mark=null;
  clearTimeout(bellTimer);$('toast').hidden=true;quoteKey='';cancelQuotes=()=>{};
  clearInterval(refreshList);clearInterval(tapeTimer);tickets={};highlights={};book=null;trades=[];
}
function watchQuotes(){
  if(!following()){stopQuotes();return}
  const stocks=symbols.filter(s=>M.cn(s)||M.hk(s));
  const key=stockSource+stocks.join(',');
  if(quoteKey!==key){
    stopQuotes();quoteKey=key;
    const stop=[];
    if(stockSource!=='broker'){
      for(const official of [false,true]){
        const all=stocks.filter(s=>!!cnSource(s)===official);
        if(!all.length||(official&&!local()))continue;
        let offset=0;
        stop.push(M.poll(async signal=>{
          const group=all.slice(offset,offset+20);
          offset=offset+20>=all.length?0:offset+20;
          return [group,await M.quotes(group,signal,official)];
        },official?60000:20000,(value,err)=>{
          if(err)all.forEach(s=>processQuote(s,null));
          else value[0].forEach(s=>processQuote(s,value[1][s]));
          showQuotes();
        }));
      }
    }
    cancelQuotes=()=>stop.forEach(f=>f());
    refreshList=setInterval(flushQuotes,250);
    tapeTimer=setInterval(()=>{if(pane==='book'&&!page)tape()},360);
  }
  const future=P.available(code())?code():null;
  const fkey=(future||'watch')+'|'+P.keys.filter(P.available).join(',');
  if(fkey===futureKey)return;
  trades=[];book=mark=null;
  function consume({s,kind,value:v}){
    if(!following())return;
    if(kind==='quote'){
      processQuote(s,v);return;
    }
    if(s!==code())return;
    if(kind==='mark'&&(!mark||mark.t<=v.t))mark={...v,s};
    else if(kind==='book'&&(!book||book.seq<v.seq)){book=v;bookTime=v.t}
    else if(kind==='trade'&&(!trades.length||trades[0].seq<v.seq)){
      trades.unshift(v);trades.length=Math.min(12,trades.length);
      if(P.has(s))processQuote(s,{t:v.t,price:v.price,prev:tickets[s]?.prev,source:'币安永续',trade:true});
    }
  }
  {
    cancelFuture();futureKey=fkey;
    cancelFuture=P.subscribe(future,item=>{
      if(futureKey!==fkey||!following())return;
      if(item.kind==='marketLost'){
        P.keys.forEach(s=>processQuote(s,null));
        if(future===code()){mark=null;trades=[]}
        return;
      }
      if(item.kind==='depthLost'){if(future===code())book=null;return}
      consume(item);
    });
  }
}
function marketEvents(){
  if(!following()||!count||!['history','stream'].includes(connection))return;
  const s=code(),state=M.health(s,tickets[s]);
  const last=rows.at(-1),frame=frames[period],now=Date.now();
  const minutes=!['1d','1w','1M'].includes(frame);
  const currentBar=minutes?AtlasFeed.next(last.t,frame)>=now-90000:
    now-last.t<=({'1d':1.5,'1w':8,'1M':32}[frame])*86400000;
  const valid=streamed(s)?connection==='stream':currentBar&&state==='快照'&&stockSource!=='broker';
  if(!valid){monitor=AtlasMonitor.create();return}
  for(const e of monitor.feed(rows,result,rules))toast(s,e.title,e.price,frameName()+' · '+(P.has(s)?'币安永续':stockLabel(s)));
}
function grid(){
  panelStop();
  const limit=assets.length;
  const controls=panels.slice(0,layout).map((idx,j)=>{
    if(idx>=limit)idx=panels[j]=start;
    const opts=order().map(k=>`<option value="${k}" ${k===idx?'selected':''}>${instrument(k)}</option>`).join('');
    return `<article class="panel mini"><div class="between"><select data-slot="${j}" aria-label="第 ${j+1} 图标的">${opts}</select><span id="value${j}"></span></div>
      <div class="miniplot" id="plot${j}"></div><div class="between"><small id="state${j}"></small><button data-focus="${j}">展开</button></div></article>`;
  }).join('');
  $('screens').innerHTML=`<div class="sectionTop"><div><h1>多屏看盘</h1><p class="copy">各图单独校验　·　点击代码替换标的</p></div>
    <div class="row"><select id="screenFrame" aria-label="多屏周期">${periods.map((v,i)=>i?`<option value="${i}" ${i===panelPeriod?'selected':''}>${v}</option>`:'').join('')}</select>
    <div class="tabs">${[2,4,6].map(n=>`<button class="${layout===n?'on':''}" data-layout="${n}">${n} 屏</button>`).join('')}</div></div></div>
    <div class="boards many${layout}">${controls}</div>`;
  const stops=[],unique=new Set(panels.slice(0,layout));panelCache.clear();
  const frame=frames[panelPeriod];
  const put=putPanel;
  for(const idx of unique){
    const s=symbols[idx];
    if(!following()){put(idx,[],'回放已冻结 · 重新连接恢复');continue}
    if(idx===active&&frame===frames[period]){put(idx,rows,$('status').textContent);continue}
    if(!allowed(s,frame)){put(idx,[],'暂无该周期 · 可切日 K');continue}
    put(idx,[],'载入中');
    if(streamed(s))stops.push(chartConnect(s,frame,a=>put(idx,a.rows||[],a.note+' · '+periods[panelPeriod])));
    else if(stockSource==='broker'||(cnSource(s)&&!local()))put(idx,[],'本机快照 · 请展开单图');
    else stops.push(M.poll(signal=>M.stocks(s,frame,stockSource,signal,tickets[s]),cnSource(s)?120000:75000,
      (data,e)=>put(idx,data||[],e?'暂不可用 · 自动重试':stockLabel(s)+' · '+periods[panelPeriod]+' · 快照')));
  }
  panelStop=()=>{stops.forEach(f=>f());panelCache.clear()};
}
function putPanel(idx,bars,status){
  if(page!==3)return;
  const old=panelCache.get(idx);
  if(!bars.length&&old?.bars.length&&status.includes('重试')&&!streamed(symbols[idx])){
    bars=old.bars;status='上次图表 · '+status;
  }
  panelCache.set(idx,{bars,status});paintPanels(idx);
}
function panelPrices(){
  panels.slice(0,layout).forEach((idx,j)=>{
    const a=panelCache.get(idx);
    if(!a||!$('value'+j))return;
    const s=symbols[idx],v=a.bars.at(-1),q=following()?tickets[s]:null;
    $('value'+j).textContent=q?.price?priceFor(s,q.price)+' · '+M.health(s,q):v?priceFor(s,v.c)+' · 图表':'—';
  });
}
function paintPanels(changed){
  panelPrices();
  if(page!==3)return;
  panels.slice(0,layout).forEach((idx,j)=>{
    if(typeof changed==='number'&&idx!==changed)return;
    const a=panelCache.get(idx),el=$('plot'+j);
    if(!a||!el)return;
    $('state'+j).textContent=a.status;
    if(a.bars.length){
      const res=analyseBars(a.bars,symbols[idx]);
      const {svg}=AtlasChart.draw({rows:a.bars,result:res,focus:res.events.findLast(major),width:el.clientWidth,height:el.clientHeight,limit:55,mini:true,visible,format:n=>priceFor(symbols[idx],n)});
      el.innerHTML=svg.replaceAll('priceArea','priceArea'+j).replace('id="guide"','').replaceAll('data-event=','data-grid-event=');
    }else{el.innerHTML='';el.textContent=a.status.includes('重试')?'K 线暂不可用':a.status}
  });
}
function terminalClick(x){
  const d=x.dataset;
  if('pane'in d){setPane(d.pane);return true}
  if('layout'in d){layout=+d.layout;grid();return true}
  if('focus'in d){
    const idx=panels[+d.focus];
    period=panelPeriod;pick(idx,'market');
    return true;
  }
  if('provider'in d){
    if(d.provider!=='web'&&!local()){observe('该来源需在本机启动 server.py 并配置行情账户。网页参考仍可使用。');return true}
    stockSource=d.provider;pick(symbols.indexOf('600519.SH'),'market');return true;
  }
  if(x.id==='toast'){go(0);setPane('alerts');$('toast').hidden=true;return true}
  if(x.id==='arm'||x.id==='disarm'){
    const p=Number($('targetPrice').value);
    if(x.id==='arm'){
      if(!Number.isFinite(p)||p<=0){$('armNote').textContent='请输入正数价格';return true}
      targets[code()]=p;
    }else delete targets[code()];
    saveRules();alertForm();return true;
  }
  if(x.id==='clearLog'){alerts=[];alertLog();return true}
  return false;
}
function terminalInit(){
  document.addEventListener('change',({target:x})=>{
    if(['levels','events'].includes(x.id)){rules[x.id]=x.checked;saveRules()}
    if(x.id==='screenFrame'){panelPeriod=+x.value;grid()}
    if(x.dataset?.slot!==undefined){panels[+x.dataset.slot]=+x.value;grid()}
  });
  new ResizeObserver(paintPanels).observe($('screens'));
  setPane('read');
}
