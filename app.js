'use strict';
const $=id=>document.getElementById(id);
const {assets,make,periods,markets,modes,symbols}=AtlasDemo;
const {colors,fmt,iso,nearest,major}=AtlasChart;
const frames=['1m','1m','5m','15m','30m','1h','4h','1d','1w','1M'];
const flags=['支撑区','压力区','结构事件','均线 MA10'];
const pct=x=>(x>=0?'+':'')+x.toFixed(2)+'%';
const delta=r=>(r.at(-1).c/r[0].o-1)*100;
const tone=x=>x>=0?'up':'down';
const term=()=>assets[active];
const code=()=>symbols[active];
const current=()=>rows.slice(0,count);
const local=()=>['127.0.0.1','localhost'].includes(location.hostname);
let active=0,period=3,mode=0,page=0,feed='demo',goldBars=false;
let rows=[],count=0,selected=null,result,focus=null,chart,playing=null;
let generation=0,cancel=()=>{},connection='',snap=null,limit=80,filter='all';
let visible=[true,true,true,true],reverse=false;
const isFile=()=>feed==='file';
const demo=()=>feed==='demo';
const label=()=>isFile()?'本地文件':demo()?'示例数据':snap?'黄金快照':connection==='stream'?'推送中':'外部行情';
const frameName=()=>isFile()?'原周期':periods[period];
const range=z=>fmt(z.low)+' – '+fmt(z.high);
const stamp=t=>iso(t).slice(5);
const observe=msg=>{$('notice').hidden=!msg;$('notice').textContent=msg};
const remember=()=>{try{localStorage.setItem('atlas.v3',JSON.stringify({reverse,custom:symbols.slice(9)}))}catch{}};
function custom(value){
  let s=value.toUpperCase().trim();
  if(/^[A-Z]{1,6}$/.test(s))s+='.US';
  if(/^\d{1,5}\.HK$/.test(s))s=Number(s.split('.')[0])+'.HK';
  if(!/^([A-Z]{1,6}(-[A-Z])?\.US|\d{1,5}\.HK|\d{6}\.(SH|SZ)|[A-Z0-9]{2,12}USDT)$/.test(s))return -1;
  if(symbols.includes(s))return symbols.indexOf(s);
  if(symbols.length>=59)return -1;
  const kind=s.endsWith('USDT')?1:s.endsWith('.US')?2:s.endsWith('.HK')?5:4;
  assets.push([s.split('.')[0],markets[kind],kind,0,0,0,['','USDT','USD','','CNY','HKD'][kind],
    kind===1?'Binance 现货':'Longbridge']);
  return symbols.push(s)-1;
}
function palette(){
  document.documentElement.style.setProperty('--up',reverse?'#008879':'#da4a47');
  document.documentElement.style.setProperty('--down',reverse?'#da4a47':'#008879');
}
try{
  const saved=JSON.parse(localStorage.getItem('atlas.v3'));
  reverse=!!saved?.reverse;
  saved?.custom?.forEach(custom);
}catch{}
palette();
function spark(data){
  if(!data.length)return '<span class="spark"></span>';
  const v=data.slice(-80).map(b=>b.c),a=Math.min(...v),z=Math.max(...v);
  const points=v.map((c,i)=>(2+i*79/Math.max(1,v.length-1)).toFixed(1)+','+(26-22*(c-a)/(z-a||1)).toFixed(1)).join(' ');
  return `<svg viewBox="0 0 83 30" class="spark ${tone(delta(data))}"><polyline points="${points}" stroke="currentColor" stroke-width="1.55" fill="none" stroke-linejoin="round"/></svg>`;
}
function sample(i){return make(i,period,i===active?mode:assets[i][5]).slice(0,count)}
function renderList(){
  const query=$('search').value.trim().toUpperCase(),scope=+$('market').value;
  let total=0;
  $('picker').innerHTML=(isFile()?'<option value="-1">本地 CSV</option>':'')+assets.map(([s],i)=>
    demo()&&i>8?'':`<option value="${i}">${s}</option>`).join('');
  $('picker').value=isFile()?-1:active;
  $('list').innerHTML=assets.map(([s,name,kind],i)=>{
    if((demo()&&i>8)||(scope&&kind!==scope)||!(name+s+symbols[i]).toUpperCase().includes(query))return '';
    total++;
    const data=demo()?sample(i):isFile()||active!==i?[]:current(),change=data.length?delta(data):0;
    const hint=isFile()?'看示例':kind===1?'点按连接':kind===3?'快照':'本机接入';
    return `<button class="li ${i===active&&!isFile()?'on':''}" data-asset="${i}">
      <span><b>${s.split('/')[0]}</b><small>${name}</small></span>${spark(data)}
      <span class="num">${data.length?`<b>${fmt(data.at(-1).c)}</b><span class="${tone(change)}">${pct(change)}</span>`:`<small>${hint}</small>`}</span></button>`;
  }).join('')||'<p class="copy pad">没有匹配的标的。</p>';
  $('list').innerHTML+='<button class="event pad" data-page="2"><span>添加代码或导入文件</span>＋</button>';
  $('num').textContent=total;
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
    limit:Math.min(limit,graph.clientWidth<530?42:limit),visible,line:!isFile()&&period===0});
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
function insights(){
  const {events}=result,levels=nearest(result,rows[count-1]?.c||0);
  const [title,body,foot]=focus?explain(focus):['等待结构确认','收盘后再判断。两个同类拐点需相隔至少 5 根，价差不超过半个 ATR。','数据不足时不会生成信号。'];
  $('intel').innerHTML=`<div class="sectionbar"><h2>图表解读</h2><span class="tag">${frameName()} · ${label()}</span></div>
    <div class="detail"><div class="between"><b class="eyebrow">${focus?.title||'观察中'}</b><small>${focus?'第 '+(focus.i+1)+' 根':''}</small></div>
    <h3>${title}</h3><p>${body}</p><div class="foot">${foot}</div></div>
    <div class="subtitle">最近有效价位</div>${[1,0].map(j=>{
      const z=levels[j];
      return `<button class="key" ${z?'data-event="'+events.findIndex(e=>e.zone===z)+'"':'disabled'}><i style="background:${colors[j]}"></i>${j?'压力':'支撑'}<b>${z?range(z):'待确认'}</b></button>`;
    }).join('')}
    <div class="subtitle between">事件记录 <small>${events.length} 条 · UTC</small></div><div class="log">${events.map((e,j)=>
      `<button class="event ${e===focus?'on':''}" data-event="${j}"><span>${e.title}</span><small>${stamp(e.t)}　›</small></button>`).reverse().join('')||'<p class="copy">暂无确认事件</p>'}</div>
    <button class="bt full" id="jump" ${focus?'':'disabled'}>回到这根 K 线　↶</button>
    ${demo()?`<div class="subtitle">对比后续走势</div><div class="alt">${modes.map((name,i)=>`<button class="${mode===i?'on':''}" data-mode="${i}">${name}</button>`).join('')}</div>`:''}`;
  if(selected!=null){
    const row=$('intel').querySelector('.event.on');
    if(row)row.parentElement.scrollTop=row.offsetTop-row.parentElement.offsetTop-44;
  }
}
function render(){
  const data=current(),b=data.at(-1),a=term();
  $('kind').className='flag'+(connection==='stream'?' isLive':'');
  $('kind').textContent=label();
  document.querySelectorAll('[data-feed]').forEach(x=>x.classList.toggle('on',x.dataset.feed===feed));
  $('import').classList.toggle('on',isFile());
  $('reload').hidden=feed!=='market';
  $('symbol').textContent=isFile()?'本地 CSV':a[0];
  $('exchange').textContent=isFile()?'仅本次使用':a[1]+' · '+(active===2&&goldBars&&!demo()?'OANDA':a[7]);
  $('source').textContent=count<rows.length?'回放中 · 已隐藏后续走势':label()+'　ⓘ';
  $('token').textContent=isFile()?'文':active===0?'₿':a[1][0];
  $('token').className='token'+(active||isFile()?' other':'');
  $('price').innerHTML=b?`<strong>${fmt(b.c)}</strong><span class="unit">${isFile()?'':a[6]}</span><b class="${tone(delta(data))}">${pct(delta(data))}</b><small>区间涨跌</small>`:
    snap?`<strong>${fmt(snap.price)}</strong> USD <small>${snap.stale?'已过期':'请求时快照'}</small>`:'<strong>—</strong>';
  $('periods').innerHTML=isFile()?'<span class="small">文件原始周期 · 已收盘柱</span>':periods.map((v,i)=>
    `<button data-period="${i}" class="${i===period?'on':''}" ${feed==='market'&&active===2&&!goldBars?'disabled':''}>${v}</button>`).join('');
  $('legend').innerHTML=flags.map((v,i)=>`<button data-layer="${i}" class="${visible[i]?'':'off'}" aria-pressed="${visible[i]}"><i style="background:${colors[i]}"></i>${v}</button>`).join('')+'<em>UTC · 柱起点</em>';
  $('tags').setAttribute('aria-label',visible.some(Boolean)?'隐藏全部图层':'显示全部图层');
  $('progress').max=rows.length||1;$('progress').value=count||1;
  $('cursor').textContent=count+' / '+rows.length;
  $('prev').disabled=count<=1;$('next').disabled=count>=rows.length;
  $('play').textContent=playing?'Ⅱ':'▶';
  $('play').setAttribute('aria-label',playing?'暂停回放':'播放回放');
  for(const id of ['play','reset','progress','tags','in','out'])$(id).disabled=!count;
  $('legend').hidden=!count;
  renderList();
  result=AtlasEngine.analyse(data);
  focus=result.events.find(e=>e.i===selected?.i&&e.kind===selected?.kind&&e.zone.at===selected?.at)
    ||result.events.findLast(major)||result.events.at(-1);
  if(count){draw();insights()}
  else{
    const quote=feed==='market'&&active===2&&!goldBars;
    $('ohlc').textContent='';
    $('graph').innerHTML=`<div class="blank"><h2>${snap?'XAU / USD　·　黄金报价':connection==='loading'?'正在载入行情':'暂时没有 K 线'}</h2>
      <p class="copy">${snap?iso(snap.t)+' UTC · 仅提供单点价格。完整 K 线可通过本机 OANDA 账户或 CSV 获取。':'可在数据源页查看连接条件，也可以导入已收盘的 OHLC 数据。'}</p>
      <div class="row"><button class="bt solid" data-page="2">查看数据源</button><button class="bt" data-feed="demo">返回示例</button></div></div>`;
    $('intel').innerHTML=`<div class="sectionbar"><h2>数据说明</h2></div><div class="detail"><h3>${quote?'快照不生成 K 线':'分析已暂停'}</h3><p>${quote?'报价按需刷新，31 秒内复用。':'仅使用完成校验的行情序列生成图表。没有可用数据时不会显示样本价格。'}</p></div>`;
  }
  if(page===1)scanner();
}
function stop(){clearInterval(playing);playing=null}
function disconnect(){generation++;cancel();cancel=()=>{}}
function openFeed(next,imported){
  stop();disconnect();observe('');
  if(next==='demo'&&active>=9)active=mode=0;
  const id=generation,frame=frames[period];
  if(next==='demo'&&feed!=='demo')mode=term()[5];
  feed=next;count=0;selected=null;rows=[];snap=null;connection='';
  function update(state,note,data=[]){
    if(id!==generation)return;
    connection=state;$('status').textContent=note;
    rows=data;count=data.length;
    if(!count)selected=null;
    render();
  }
  if(demo())return update('demo','合成样本 · 各周期独立 · UTC',make(active,period,mode));
  if(isFile())return update('file','仅本地解析 · 按已收盘处理 · UTC',imported);
  update('loading','正在请求 '+code());
  const failed=err=>update('paused',err.message+' · 可刷新重试');
  if(term()[2]===1){
    cancel=AtlasFeed.connect(code(),frame,({state,rows,note,lag})=>{
      update(state,'Binance · '+note+(state==='stream'?' · 事件时差 '+lag+' ms':state==='paused'?' · 自动重试中':''),rows);
    });
  }else if(active===2&&!goldBars){
    AtlasFeed.gold().then(q=>{
      if(id!==generation)return;
      snap=q;update('quote','Gold API · '+iso(q.t)+' UTC · 按需刷新');
    },failed);
  }else if(!local())update('paused','需在本机启动 server.py 并配置行情账户');
  else{
    const controller=new AbortController();cancel=()=>controller.abort();
    AtlasFeed.privateBars(code(),frame,controller.signal).then(({rows})=>{
      update('history',(active===2?'OANDA 中间价':'Longbridge 未复权')+' · 历史快照 · 手动刷新',rows);
    },failed);
  }
}
function pick(i,source=feed){
  if(!assets[i])return;
  active=i;mode=term()[5];$('search').value='';$('market').value=0;
  go(0);openFeed(source==='file'?(i>8?'market':'demo'):source);
}
function seek(n,auto=false,keep=false){
  if(!rows.length)return;
  if(!auto)stop();
  if(feed==='market'&&connection!=='frozen'){
    disconnect();connection='frozen';$('status').textContent='回放已冻结行情 · 点刷新重新连接';
  }
  if(!keep)selected=null;
  count=Math.max(1,Math.min(rows.length,n));
  if(count===rows.length)stop();
  render();
}
function scanner(){
  const opts={all:'全部事件',up:'突破',down:'跌破',hold:'回踩',reject:'反抽',fail:'失效'};
  const cards=(demo()?assets.slice(0,9):[term()]).map(([s,name],j)=>{
    const data=demo()?sample(j):current();
    if(!data.length)return '';
    const e=AtlasEngine.analyse(data).events.findLast(v=>filter==='all'?major(v):filter==='fail'?['fail','recover'].includes(v.kind):v.kind===filter);
    if(!e)return '';
    const i=demo()?j:active;
    return `<tr><td><b>${isFile()?'CSV':s}</b>　${isFile()?'':name}</td><td>${spark(data)}</td><td><span class="tag">${e.title}</span></td><td>${range(e.zone)}</td><td>${stamp(e.t)}</td><td>${data.length-e.i-1} 根前</td><td><button data-review="${i}" data-index="${e.i}" data-key="${e.kind}" data-zone="${e.zone.at}">回看 ↗</button></td></tr>`;
  }).join('');
  $('scanner').innerHTML=`<div class="sectionTop"><div><h1>信号筛选</h1><p class="copy">${label()} · ${frameName()} · ${demo()?'9 个模拟标的':'仅当前数据序列'} · 每个标的展示最近一次匹配</p></div>
    <div class="tabs">${Object.entries(opts).map(([k,v])=>`<button class="${filter===k?'on':''}" data-filter="${k}">${v}</button>`).join('')}</div></div>
    <div class="panel tablewrap"><table class="matrix"><thead><tr>${['标的','走势','事件','确认区间','柱起点 UTC','距当前','复盘'].map(v=>'<th>'+v+'</th>').join('')}</tr></thead><tbody>${cards||'<tr><td colspan="7">当前数据没有匹配的事件。</td></tr>'}</tbody></table></div>
    <div class="note">历史事件可能已经失效。回看时会隐藏事件之后的全部柱，再逐根验证。</div>`;
}
function sources(){
  $('sources').innerHTML=`<div class="sectionTop"><div><h1>数据源</h1><p class="copy">按需连接。只在数据源允许的地区和用途下使用，公开展示需另行核对许可。</p></div><button class="bt" data-page="0">返回看盘 ↗</button></div>
  <div class="sourceGrid">
  <article class="panel"><span class="tag green">公开接口</span><h2>加密资产 · Binance 现货</h2><p class="copy">最多 500 根原生历史 K 线，随后接收同周期推送。连接中断时停止确认并回补。事件时差包含网络与本机时钟偏差。</p>
   <div class="row"><button class="bt solid" data-link="0">连接 BTC/USDT</button><button class="bt" data-link="8">ETH/USDT</button></div></article>
  <article class="panel"><span class="tag orange">快照 / 账户</span><h2>黄金 · XAU/USD</h2><p class="copy">Gold API 仅取美元报价。完整 K 线使用本机 OANDA Practice 的中间价，不展示交易量。取决于账户和地区权限。</p>
   <div class="row"><button class="bt solid" data-link="2">获取快照</button><button class="bt" id="oanda">本机黄金 K 线</button></div></article>
  <article class="panel"><span class="tag">本机服务</span><h2>美股、A 股与港股</h2><p class="copy">使用 Longbridge 的个人账户权限读取历史快照。代码如 MSFT.US、600519.SH、700.HK。也可在此添加 SOLUSDT 等现货交易对。新增代码保存在本机，最多 50 个。</p>
   <div class="row"><input id="ticker" placeholder="输入完整代码" aria-label="新增代码" maxlength="16"><button class="bt solid" id="add">添加并连接</button><button class="bt" id="clear">清除新增</button></div></article>
  <article class="panel"><span class="tag">离线</span><h2>本地 CSV · 逐根分析</h2><p class="copy">导入最多 5000 根已收盘数据，时间含时区且严格递增。请先核对周期、复权和交易日。文件内容仅保留在当前页面内存中。</p>
   <div class="row"><button class="bt" id="localfile">选择文件</button><a href="./example.csv" download>下载示例 CSV ↓</a><a href="https://github.com/Dotds/KLineAtlas" target="_blank" rel="noopener">项目文档 ↗</a></div></article></div>
   <div class="note">分时展示 1 分钟收盘折线。图表时间统一使用 UTC，标签指向确认柱的起点。半透明柱尚未收盘。空心圆标记拐点，色带从确认柱开始。规则步长暂按 0.01 计算。</div>`;
}
function go(n){
  stop();page=n;
  ['desk','scanner','sources'].forEach((s,i)=>$(s).hidden=n!==i);
  document.querySelectorAll('nav button').forEach(x=>x.classList.toggle('on',+x.dataset.page===n));
  if(n===2)sources();else if(n===1)scanner();else render();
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
  const d=x.dataset;
  if('page'in d)return go(+d.page);
  if('feed'in d){go(0);return openFeed(d.feed)}
  if('asset'in d)return pick(+d.asset);
  if('link'in d){goldBars=false;return pick(+d.link,'market')}
  if('period'in d){period=+d.period;return openFeed(feed)}
  if('mode'in d){mode=+d.mode;rows=make(active,period,mode);return seek(count)}
  if('layer'in d){visible[d.layer]=!visible[d.layer];return render()}
  if('filter'in d){filter=d.filter;return scanner()}
  if('event'in d){
    const v=result.events[+d.event];
    if(!v)return;
    selected={i:v.i,kind:v.kind,at:v.zone.at};stop();return render();
  }
  if('review'in d){
    if(demo()&&active!==+d.review){active=+d.review;mode=term()[5];rows=make(active,period,mode)}
    selected={i:+d.index,kind:d.key,at:+d.zone};
    seek(+d.index+1,false,true);return go(0);
  }
  switch(x.id){
    case 'oanda':goldBars=true;return pick(2,'market');
    case 'clear':
      if(active>=9)pick(0,'demo');
      assets.splice(9);symbols.splice(9);remember();render();observe('新增代码已清除');return;
    case 'add':{
      const i=custom($('ticker').value);
      if(i<0)return observe('请核对市场后缀和代码，或清除已有的 50 个新增代码');
      remember();return pick(i,'market');
    }
    case 'import':case 'localfile':return $('file').click();
    case 'reload':return openFeed('market');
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
new ResizeObserver(draw).observe($('graph'));
openFeed('demo');
