'use strict';
const $=id=>document.getElementById(id);
const {assets,periods,markets,symbols,start,base,order}=AtlasCatalog;
const {colors,iso,nearest,major}=AtlasChart;
const fmt=x=>priceFor(isFile()?'':code(),x);
const frames=['1m','1m','5m','15m','30m','1h','4h','1d','1w','1M'];
const flags=['支撑区','压力区','结构事件','均线 MA10'];
const pct=x=>(x>=0?'+':'')+x.toFixed(2)+'%';
const delta=r=>(r.at(-1).c/r[0].o-1)*100;
const tone=x=>x>=0?'up':'down';
const term=()=>assets[active];
const code=()=>symbols[active];
const current=()=>rows.slice(0,count);
const local=()=>['127.0.0.1','localhost'].includes(location.hostname);
let active=start,period=3,page=0,feed='market',goldBars=false;
let rows=[],count=0,selected=null,result,focus=null,chart,playing=null;
let generation=0,cancel=()=>{},connection='',snap=null,limit=80,filter='all';
let visible=[true,true,true,true],reverse=false;
const isFile=()=>feed==='file';
const label=()=>isFile()?'本地文件':connection==='frozen'?'回放冻结':snap?'黄金快照':connection==='stream'?'推送中':connection==='paused'?'图表暂停':connection==='loading'?'连接中':'行情快照';
const frameName=()=>isFile()?'原周期':periods[period];
const range=z=>fmt(z.low)+' – '+fmt(z.high);
const stamp=t=>iso(t).slice(5);
const observe=msg=>{$('notice').hidden=!msg;$('notice').textContent=msg};
const remember=()=>{try{localStorage.setItem('atlas.v3',JSON.stringify({reverse,custom:symbols.slice(base)}))}catch{}};
function custom(value,restore=false){
  let s=value.toUpperCase().trim();
  if(P.has(s))return symbols.indexOf(s);
  if(!restore&&P.has(s+'.P'))return symbols.indexOf(s+'.P');
  if(/^[A-Z]{1,6}$/.test(s)&&!s.endsWith('USDT'))s+='.US';
  if(/^\d{1,5}\.HK$/.test(s))s=Number(s.split('.')[0])+'.HK';
  if(!/^([A-Z]{1,6}(-[A-Z])?\.US|\d{1,5}\.HK|\d{6}\.(SH|SZ)|[A-Z0-9]{2,12}USDT)$/.test(s))return -1;
  if(symbols.includes(s))return symbols.indexOf(s);
  if(symbols.length>=base+50)return -1;
  const kind=s.endsWith('USDT')?1:s.endsWith('.US')?2:s.endsWith('.HK')?5:4;
  assets.push([s.split('.')[0],markets[kind],kind,['','USDT','USD','','CNY','HKD'][kind],
    kind===1?'Binance 现货':s]);
  return symbols.push(s)-1;
}
function palette(){
  document.documentElement.style.setProperty('--up',reverse?'#008879':'#da4a47');
  document.documentElement.style.setProperty('--down',reverse?'#da4a47':'#008879');
}
try{
  const saved=JSON.parse(localStorage.getItem('atlas.v3'));
  reverse=!!saved?.reverse;
  saved?.custom?.forEach(s=>custom(s,true));
}catch{}
palette();
function spark(data){
  if(!data.length)return '<span class="spark"></span>';
  const v=data.slice(-80).map(b=>b.c),a=Math.min(...v),z=Math.max(...v);
  const points=v.map((c,i)=>(2+i*79/Math.max(1,v.length-1)).toFixed(1)+','+(26-22*(c-a)/(z-a||1)).toFixed(1)).join(' ');
  return `<svg viewBox="0 0 83 30" class="spark ${tone(delta(data))}"><polyline points="${points}" stroke="currentColor" stroke-width="1.55" fill="none" stroke-linejoin="round"/></svg>`;
}
let lastPicker='',lastList='';
function renderList(){
  const query=$('search').value.trim().toUpperCase(),scope=+$('market').value;
  let total=0;
  const options=(isFile()?'<option value="-1">本地 CSV</option>':'')+order().map(i=>`<option value="${i}">${instrument(i)}</option>`).join('');
  if(lastPicker!==options){$('picker').innerHTML=options;lastPicker=options}
  const selectedCode=String(isFile()?-1:active);
  if($('picker').value!==selectedCode)$('picker').value=selectedCode;
  let entries=order().map(i=>{
    const [s,name,kind]=assets[i];
    if((scope&&kind!==scope)||!(name+instrument(i)+symbols[i]).toUpperCase().includes(query))return '';
    total++;
    if(following()){
      const key=symbols[i],q=tickets[key],h=highlights[key],fresh=h&&Date.now()-h.at<1060;
      const change=q?.prev?(q.price/q.prev-1)*100:null,quality=M.health(key,q);
      return `<button data-asset="${i}" class="li qrow ${i===active?'on':''} ${fresh?'flash-'+h.tone:''}">
      <span><b>${s}</b><small>${kind===6?'永续 · ':''}${name}</small></span>
      <span class="qstate ${quality==='推送'?'flow':''}">${q?quality:stockSource==='broker'&&[2,4,5].includes(kind)?'本机':'等待'}</span>
      <span class="num"><b>${q?.price?priceFor(key,q.price):'—'}</b><span class="${change==null?'small':tone(change)}">${change==null?'—':pct(change)}</span></span></button>`;
    }
    const data=isFile()||active!==i?[]:current(),change=data.length?delta(data):0;
    const hint='连接行情';
    return `<button class="li ${i===active&&!isFile()?'on':''}" data-asset="${i}">
      <span><b>${s}</b><small>${kind===6?'永续 · ':''}${name}</small></span>${spark(data)}
      <span class="num">${data.length?`<b>${fmt(data.at(-1).c)}</b><span class="${tone(change)}">${pct(change)}</span>`:`<small>${hint}</small>`}</span></button>`;
  }).join('')||'<p class="copy pad">没有匹配的标的。</p>';
  entries+='<button class="event pad" data-page="2"><span>添加代码或导入文件</span>＋</button>';
  if(lastList!==entries){$('list').innerHTML=entries;lastList=entries}
  $('num').textContent=total;
  $('listNote').textContent=following()?'股票较昨收 · 永续及币对近 24h':'涨跌按已加载区间计算';
}
function readBar(i){
  const b=rows[i];
  if(!b){$('ohlc').textContent='';return}
  $('ohlc').innerHTML=`<span>${iso(b.t)} UTC</span>`+['o','h','l','c'].map((k,j)=>
    `<span><label>${'开高低收'[j]}</label><b class="${tone(b.c-b.o)}">${fmt(b[k])}</b></span>`).join('')+
    (b.v==null?'':`<span><label>量</label>${b.v.toLocaleString('en-US',{maximumFractionDigits:4})}</span>`)+
    (!b.closed?'<span class="tag orange">未收盘</span>':'');
}
function draw(){
  if(page!==0||!count)return;
  const graph=$('graph');
  chart=AtlasChart.draw({rows:current(),result,focus,width:graph.clientWidth,height:graph.clientHeight,
    format:fmt,limit:Math.min(limit,graph.clientWidth<530?42:limit),visible,line:!isFile()&&period===0});
  graph.innerHTML=chart.svg;
  readBar(count-1);
}
function explain(e){
  const {kind:k,zone:z,i,c,atr,ratio}=e,b=rows[i],up=z.side==='h';
  const limit=fmt(up?z.high+.1*atr:z.low-.1*atr);
  const vol=ratio==null?'缺少可比较的量，仅判断价格。':`量为前 20 根中位数的 ${ratio.toFixed(2)} 倍${ratio>=1.5?'，达到放量标准':''}。`;
  if(['up','down'].includes(k))return [`收盘${up?'上穿':'跌破'} ${limit}`,`收于 ${fmt(c)}，已越过原${up?'压力':'支撑'}区及 0.1 ATR 缓冲。${vol}`,`随后 10 根内收盘${up?'低于 '+fmt(z.low):'高于 '+fmt(z.high)} 则失效。`];
  if(['fail','recover'].includes(k))return ['收盘穿过区间另一侧',`第 ${e.origin+1} 根的${up?'突破':'跌破'}在第 ${i+1} 根失效。收盘 ${fmt(c)}，原区间 ${range(z)}。`,'历史信号保留，等待新的结构形成。'];
  if(['hold','reject'].includes(k))return [up?'回踩后收在上沿之上':'反抽后收在下沿之下',`${up?'最低':'最高'}触及 ${fmt(up?b.l:b.h)}，收盘回到 ${fmt(c)}。距离第 ${e.origin+1} 根越界已过 ${i-e.origin} 根。`,`观察期内收盘${up?'低于 '+fmt(z.low):'高于 '+fmt(z.high)} 则失效。`];
  if(k==='expire')return ['观察窗口结束','越界后 10 根已收盘 K 线未出现确认的回测或失效。','该区域停止追踪。'];
  return [up?'两次冲高受阻':'两次低点相近',`第 ${z.a+1}、${z.b+1} 根${up?'高点':'低点'}形成 ${range(z)}。右侧两根均已收盘。`,`越界需收盘穿过边界及 0.1 ATR 缓冲，单根影线不确认。`];
}
let lastInsights='';
function insights(){
  const {events}=result,levels=nearest(result,rows[count-1]?.c||0);
  const [title,body,foot]=focus?explain(focus):['等待结构确认','收盘后再判断。两个同类拐点需相隔至少 5 根，价差不超过半个 ATR。','数据不足时不会生成信号。'];
  const markup=`<div class="sectionbar"><h2>图表解读</h2><span class="tag">${frameName()} · ${label()}</span></div>
    <div class="detail"><div class="between"><b class="eyebrow">${focus?.title||'观察中'}</b><small>${focus?'第 '+(focus.i+1)+' 根':''}</small></div>
    <h3>${title}</h3><p>${body}</p><div class="foot">${foot}</div></div>
    <div class="subtitle">最近有效价位</div>${[1,0].map(j=>{
      const z=levels[j];
      return `<button class="key" ${z?'data-event="'+events.findIndex(e=>e.zone===z)+'"':'disabled'}><i style="background:${colors[j]}"></i>${j?'压力':'支撑'}<b>${z?range(z):'待确认'}</b></button>`;
    }).join('')}
    <div class="subtitle between">事件记录 <small>${events.length} 条 · UTC</small></div><div class="log">${events.map((e,j)=>
      `<button class="event ${e===focus?'on':''}" data-event="${j}"><span>${e.title}</span><small>${stamp(e.t)}　›</small></button>`).reverse().join('')||'<p class="copy">暂无确认事件</p>'}</div>
    <button class="bt full" id="jump" ${focus?'':'disabled'}>回到这根 K 线</button>
`;
  if(markup!==lastInsights){$('intel').innerHTML=markup;lastInsights=markup}
  if(selected!=null){
    const row=$('intel').querySelector('.event.on');
    if(row)row.parentElement.scrollTop=row.offsetTop-row.parentElement.offsetTop-44;
  }
}
function render(){
  const data=current(),b=data.at(-1),a=term();
  $('liveMeta').hidden=!following();
  $('contractStats').hidden=!following()||!P.has(code());
  $('kind').className='flag'+(connection==='stream'?' isLive':'');
  $('kind').textContent=label();
  document.querySelectorAll('[data-feed]').forEach(x=>x.classList.toggle('on',x.dataset.feed===feed));
  $('import').classList.toggle('on',isFile());
  $('reload').hidden=feed!=='market';
  $('symbol').textContent=isFile()?'本地 CSV':instrument(active);
  $('exchange').textContent=isFile()?'仅本次使用':a[1]+' · '+(active===2&&goldBars?'OANDA':a[4]);
  $('source').textContent=count<rows.length?'回放中 · 已隐藏后续走势':label()+'　ⓘ';
  $('token').textContent=isFile()?'文':active===0||active===start?'₿':P.has(code())?a[0][0]:a[1][0];
  $('token').className='token'+((active!==0&&active!==start)||isFile()?' other':'');
  $('price').innerHTML=b?`<strong>${fmt(b.c)}</strong><span class="unit">${isFile()?'':a[3]}</span><b class="${tone(delta(data))}">${pct(delta(data))}</b><small>区间涨跌</small>`:
    snap?`<strong>${fmt(snap.price)}</strong> USD <small>${snap.stale?'已过期':'请求时快照'}</small>`:'<strong>—</strong>';
  $('periods').innerHTML=isFile()?'<span class="small">文件原始周期 · 已收盘柱</span>':periods.map((v,i)=>
    `<button data-period="${i}" class="${i===period?'on':''}" ${!allowed(code(),frames[i])?'disabled':''}>${v}</button>`).join('');
  $('legend').innerHTML=flags.map((v,i)=>`<button data-layer="${i}" class="${visible[i]?'':'off'}" aria-pressed="${visible[i]}"><i style="background:${colors[i]}"></i>${v}</button>`).join('')+'<em>UTC · 柱起点</em>';
  $('tags').setAttribute('aria-label',visible.some(Boolean)?'隐藏全部图层':'显示全部图层');
  $('progress').max=rows.length||1;$('progress').value=count||1;
  $('cursor').textContent=count+' / '+rows.length;
  $('prev').disabled=count<=1;$('next').disabled=count>=rows.length;
  $('play').textContent=playing?'Ⅱ':'▶';
  $('play').setAttribute('aria-label',playing?'暂停回放':'播放回放');
  for(const id of ['play','reset','progress','tags','in','out'])$(id).disabled=!count;
  $('legend').hidden=!count;
  if(!following())renderList();
  result=analyseBars(data,isFile()?'':code());
  focus=result.events.find(e=>e.i===selected?.i&&e.kind===selected?.kind&&e.zone.at===selected?.at)
    ||result.events.findLast(major)||result.events.at(-1);
  if(count){if(!page){draw();insights()}}
  else{
    lastInsights='';
    const quote=feed==='market'&&active===2&&!goldBars;
    $('ohlc').textContent='';
    $('graph').innerHTML=`<div class="blank"><h2>${snap?'XAU / USD　·　黄金报价':connection==='loading'?'正在载入行情':'暂时没有 K 线'}</h2>
      <p class="copy">${snap?iso(snap.t)+' UTC · 仅提供单点价格。完整 K 线可通过本机 OANDA 账户或 CSV 获取。':'可在数据源页查看连接条件，也可以导入已收盘的 OHLC 数据。'}</p>
      <div class="row"><button class="bt solid" data-page="2">查看数据源</button><button class="bt" data-feed="market">重试连接</button></div></div>`;
    $('intel').innerHTML=`<div class="sectionbar"><h2>数据说明</h2></div><div class="detail"><h3>${quote?'快照不生成 K 线':'分析已暂停'}</h3><p>${quote?'报价每 35 秒检查一次。':'仅使用完成校验的行情序列生成图表。数据不可用时暂停分析。'}</p></div>`;
  }
  if(following())showQuotes();
  if(page===1)scanner();
  if(page===3&&following()&&frames[panelPeriod]===frames[period]&&panels.includes(active))putPanel(active,rows,$('status').textContent);
}
function stop(){clearInterval(playing);playing=null}
function disconnect(){generation++;cancel();cancel=()=>{}}
function openFeed(next,imported){
  stop();disconnect();observe('');
  feed=next;count=0;selected=null;rows=[];snap=null;connection='';monitor=AtlasMonitor.create();
  if(!allowed(code(),frames[period])&&active!==2)period=7;
  const id=generation,frame=frames[period],sym=code();
  setPane(pane);
  function update(state,note,data=[]){
    if(id!==generation)return;
    connection=state;$('status').textContent=note;
    rows=data;count=data.length;
    if(!count)selected=null;
    if(!count||state==='paused'||state==='history'&&streamed(sym))monitor=AtlasMonitor.create();
    render();
    if(following())marketEvents();
  }
  if(!following())stopQuotes();
  if(isFile())return update('file','仅本地解析 · 按已收盘处理 · UTC',imported);
  update('loading','正在请求 '+instrument(active));
  if((active===2&&goldBars||stockSource==='broker'&&[2,4,5].includes(term()[2])||cnSource(sym))&&!local()){
    stopQuotes();return update('paused','需在本机启动 server.py 并配置行情账户');
  }
  watchQuotes();showQuotes();
  if(streamed(sym)){
    cancel=chartConnect(sym,frame,({state,rows,note,lag})=>{
      update(state,(P.has(sym)?'Binance 永续':'Binance 现货')+' · '+note+(state==='stream'?' · 事件时差 '+lag+' ms':!P.has(sym)&&state==='paused'?' · 自动重试中':''),rows);
    });
  }else if(active===2&&!goldBars){
    const q=tickets[sym];
    if(q?.price&&!q.off){snap=q;update('quote','Gold API · 每 35 秒检查')}
    else if(q?.off)update('paused','黄金快照不可用 · 自动重试中');
  }else{
    const src=active===2?'broker':stockSource,provider=active===2?'OANDA':stockLabel(sym);
    const ms=src==='broker'||cnSource(sym)?90000:60000;
    cancel=M.poll(signal=>M.stocks(sym,frame,src,signal,tickets[sym]),ms,(bars,err)=>{
      if(err){update('paused',provider+' · K 线暂不可用 · '+err.message+' · 自动重试');return}
      update('history',provider+' · '+periods[period]+'快照 · '+ms/1000+' 秒检查一次'+(bars.at(-1).closed?'':' · 末根未确认'),bars);
    });
  }
}
function pick(i,source=feed){
  if(!assets[i])return;
  active=i;$('search').value='';if(+$('market').value!==term()[2])$('market').value=0;
  go(0,false);openFeed(source==='file'?'market':source);
}
function seek(n,auto=false,keep=false){
  if(!rows.length)return;
  if(!auto)stop();
  if(feed==='market'&&connection!=='frozen'){
    disconnect();stopQuotes();connection='frozen';setPane(pane);$('status').textContent='回放已冻结行情 · 点「重新连接」恢复';
  }
  if(!keep)selected=null;
  count=Math.max(1,Math.min(rows.length,n));
  if(count===rows.length)stop();
  render();
}
function scanner(){
  const opts={all:'全部事件',up:'突破',down:'跌破',hold:'回踩',reject:'反抽',fail:'失效'};
  const cards=[term()].map(([s,name])=>{
    const data=current();
    if(!data.length)return '';
    const e=result.events.findLast(v=>filter==='all'?major(v):filter==='fail'?['fail','recover'].includes(v.kind):v.kind===filter);
    if(!e)return '';
    const i=active;
    return `<tr><td><b>${isFile()?'CSV':instrument(active)}</b>　${isFile()?'':name}</td><td>${spark(data)}</td><td><span class="tag">${e.title}</span></td><td>${range(e.zone)}</td><td>${stamp(e.t)}</td><td>${data.length-e.i-1} 根前</td><td><button data-review="${i}" data-index="${e.i}" data-key="${e.kind}" data-zone="${e.zone.at}">回看</button></td></tr>`;
  }).join('');
  $('scanner').innerHTML=`<div class="sectionTop"><div><h1>信号筛选</h1><p class="copy">${label()} · ${frameName()} · 仅当前图表 · 每个标的展示最近一次匹配</p></div>
    <div class="tabs">${Object.entries(opts).map(([k,v])=>`<button class="${filter===k?'on':''}" data-filter="${k}">${v}</button>`).join('')}</div></div>
    <div class="panel tablewrap"><table class="matrix"><thead><tr>${['标的','走势','事件','确认区间','柱起点 UTC','距当前','复盘'].map(v=>'<th>'+v+'</th>').join('')}</tr></thead><tbody>${cards||'<tr><td colspan="7">当前数据没有匹配的事件。</td></tr>'}</tbody></table></div>
    <div class="note">历史事件可能已经失效。回看时会隐藏事件之后的全部柱，再逐根验证。</div>`;
}
function sources(){
  $('sources').innerHTML=`<div class="sectionTop"><div><h1>数据源</h1><p class="copy">打开页面即向对应来源请求自选行情。仅在获准的地区和用途下使用。导入 CSV 或逐根回放会暂停连接。</p></div><button class="bt" data-page="0">返回看盘</button></div>
  <div class="sourceGrid">
  <article class="panel"><span class="tag green">13 个合约</span><h2>Binance · USDT 永续</h2>
    <p class="copy">使用成交价 K 线，独立显示标记价、指数价与资金费率。美股、港股和黄金相关合约均以 USDT 报价。支持五档和聚合成交，行情只读。</p>
    <div class="contracts">${P.keys.map(k=>`<button class="bt" data-link="${symbols.indexOf(k)}">${P.pair(k)}</button>`).join('')}</div></article>
  <article class="panel"><span class="tag green">公开接口</span><h2>加密资产 · Binance 现货</h2><p class="copy">最多 500 根原生历史 K 线，随后接收同周期推送。连接中断时停止确认并回补。事件时差包含网络与本机时钟偏差。</p>
   <div class="row"><button class="bt solid" data-link="0">连接 BTC/USDT</button><button class="bt" data-link="8">ETH/USDT</button></div></article>
  <article class="panel"><span class="tag orange">快照 / 账户</span><h2>黄金 · XAU/USD</h2><p class="copy">Gold API 仅取美元报价。完整 K 线使用本机 OANDA Practice 的中间价，不展示交易量。取决于账户和地区权限。</p>
   <div class="row"><button class="bt solid" data-link="2">获取快照</button><button class="bt" id="oanda">本机黄金 K 线</button></div></article>
  <article class="panel"><span class="tag orange">直连 · 可能延迟</span><h2>沪深、港股与美股 · 网页参考</h2>
   <p class="copy">浏览器向腾讯网页接口发送观察列表中的股票代码，分组轮询快照。沪深可选分钟图，港美股使用日、周、月 K。第三方可能限频、停止服务或返回延迟行情。仅在获准的个人场景下使用。</p>
   <div class="row"><button class="bt solid" data-provider="web">查看沪股</button><button class="bt" data-link="4">腾讯控股</button><button class="bt" data-link="5">苹果</button></div></article>
  <article class="panel"><span class="tag">本机授权</span><h2>同花顺与长桥</h2><p class="copy">需在本机运行 server.py 并配置密钥。同花顺模式仅沪深切换为官方批量快照与日周月历史，港美股使用网页参考。长桥为当前标的历史快照。切回网页请点击「查看沪股」。</p>
    <div class="row"><button class="bt" data-provider="ths">同花顺 · A 股</button><button class="bt" data-provider="broker">长桥 · 股票</button></div></article>
  <article class="panel"><span class="tag">观察列表</span><h2>添加代码</h2><p class="copy">可输入 MSFT.US、600519.SH、700.HK 或 SOLUSDT。上方 13 个合约代码优先打开永续，BTC 和 ETH 现货可单独选择。自选最多新增 50 个，仅保存在本机。</p>
   <div class="row"><input id="ticker" placeholder="输入完整代码" aria-label="新增代码" maxlength="16"><button class="bt solid" id="add">添加并连接</button><button class="bt" id="clear">清除新增</button></div></article>
  <article class="panel"><span class="tag">离线</span><h2>本地 CSV · 逐根分析</h2><p class="copy">导入最多 5000 根已收盘数据，时间含时区且严格递增。表头为 time,open,high,low,close,volume，时间含时区。文件仅在本机处理。</p>
   <div class="row"><button class="bt" id="localfile">选择文件</button><a href="https://github.com/Dotds/KLineAtlas" target="_blank" rel="noopener">项目文档</a></div></article></div>
   <div class="note">分时展示 1 分钟收盘折线。图表时间统一使用 UTC，标签指向确认柱的起点。半透明柱尚未收盘。空心圆标记拐点，色带从确认柱开始。永续使用对应合约的价格步长，其他市场暂按 0.01 计算。</div>`;
}
function go(n,refresh=true){
  if(n===3&&isFile()){observe('CSV 仅含单个标的。请先返回实时行情。');return}
  stop();panelStop();page=n;
  if(n===0&&pane==='alerts'){unread=0;$('alertNum').textContent=''}
  ['desk','scanner','sources','screens'].forEach((s,i)=>$(s).hidden=n!==i);
  document.querySelectorAll('nav button').forEach(x=>x.classList.toggle('on',+x.dataset.page===n));
  if(n===3)grid();else if(n===2)sources();else if(n===1)scanner();else if(refresh)render();
}
$('market').innerHTML=markets.map((v,i)=>`<option value="${i}">${v}</option>`).join('');
$('market').onchange=$('search').oninput=renderList;
$('picker').onchange=e=>pick(+e.target.value);
$('progress').oninput=e=>seek(+e.target.value);
$('file').onchange=async e=>{
  const f=e.target.files[0];e.target.value='';
  if(!f)return;
  try{
    if(f.size>2000000)throw Error('CSV 文件不能超过 2 MB');
    const data=AtlasFeed.parseCSV(await f.text());
    go(0);openFeed('file',data);
  }catch(err){observe(err.message)}
};
$('graph').onmousemove=e=>{
  if(!count||!chart)return;
  const i=chart.at(e.clientX-$('graph').getBoundingClientRect().left);
  readBar(i);
  $('guide')?.setAttribute('d','M'+chart.x(i)+' 8V'+($('graph').clientHeight-24));
};
$('graph').onmouseleave=()=>{if(count)readBar(count-1);$('guide')?.setAttribute('d','')};
$('graph').onkeydown=e=>{
  if(['ArrowLeft','ArrowRight'].includes(e.key)){e.preventDefault();seek(count+(e.key==='ArrowLeft'?-1:1))}
};
document.addEventListener('click',e=>{
  const x=e.target.closest('button,[data-event]');
  if(!x||x.disabled)return;
  if(terminalClick(x))return;
  const d=x.dataset;
  if('page'in d)return go(+d.page);
  if('feed'in d){
    const multi=page===3;go(0);openFeed(d.feed);if(multi)go(3);return;
  }
  if('asset'in d)return pick(+d.asset);
  if('link'in d){goldBars=false;if([4,5].includes(+d.link))stockSource='web';return pick(+d.link,'market')}
  if('period'in d){period=+d.period;return openFeed(feed)}
  if('layer'in d){visible[d.layer]=!visible[d.layer];return render()}
  if('filter'in d){filter=d.filter;return scanner()}
  if('event'in d){
    const v=result.events[+d.event];
    if(!v)return;
    selected={i:v.i,kind:v.kind,at:v.zone.at};stop();return render();
  }
  if('review'in d){
    selected={i:+d.index,kind:d.key,at:+d.zone};
    seek(+d.index+1,false,true);return go(0);
  }
  switch(x.id){
    case 'oanda':
      if(!local())return observe('黄金 K 线需在本机启动 server.py 并配置 OANDA Practice。仍可获取网页快照。');
      goldBars=true;return pick(2,'market');
    case 'clear':
      if(active>=base)pick(start,'market');
      assets.splice(base);symbols.splice(base);remember();if(following())watchQuotes();render();observe('新增代码已清除');return;
    case 'add':{
      const i=custom($('ticker').value);
      if(i<0)return observe('请核对市场后缀和代码，或清除已有的 50 个新增代码');
      remember();return pick(i,'market');
    }
    case 'import':case 'localfile':return $('file').click();
    case 'reload':stopQuotes();openFeed('market');if(page===3)grid();return;
    case 'color':reverse=!reverse;palette();remember();return;
    case 'tags':visible=visible.map(()=>!visible.some(Boolean));return render();
    case 'in':limit=Math.max(20,Math.floor(limit/2));return draw();
    case 'out':limit=Math.min(240,limit*2);return draw();
    case 'prev':return seek(count-1);
    case 'next':return seek(count+1);
    case 'reset':return seek(rows.length);
    case 'jump':return seek(focus.i+1,false,true);
    case 'play':
      if(playing){stop();return render()}
      if(count===rows.length)seek(Math.max(1,count-20));
      else seek(count);
      playing=setInterval(()=>seek(count+1,true),650);return render();
  }
});
terminalInit();
new ResizeObserver(draw).observe($('graph'));
openFeed('market');
