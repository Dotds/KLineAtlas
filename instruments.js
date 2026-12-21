/* Metadata only. The directory never supplies a price or silently substitutes a market. */
'use strict';
globalThis.AtlasInstruments=(()=>{
  const seed=[
    ['BTC','比特币',.1],['ETH','以太坊',.01],['XAU','黄金',.01,'COMMODITY'],
    ['NVDA','英伟达',.01,'EQUITY'],['AAPL','苹果',.01,'EQUITY'],['SOXL','半导体 ETF',.01,'EQUITY'],
    ['PONS','Pons',.0001],['MU','美光科技',.01,'EQUITY'],['MINIMAX','MiniMax',.01,'HK_EQUITY'],
    ['MON','Monad',.000001],['BTW','BTW',.0001],['MRNA','Moderna',.01,'EQUITY'],
    ['INTC','英特尔',.01,'EQUITY'],['ZHIPU','智谱',.01,'HK_EQUITY'],['CRCL','Circle',.01,'EQUITY'],
    ['SOL','Solana',.01],['BNB','BNB',.01],['XRP','XRP',.0001],['DOGE','狗狗币',.00001],
    ['TSLA','特斯拉',.01,'EQUITY'],['MSFT','微软',.01,'EQUITY'],['AMZN','亚马逊',.01,'EQUITY'],
    ['META','Meta',.01,'EQUITY'],['AMD','超威半导体',.01,'EQUITY'],['GOOGL','谷歌',.01,'EQUITY']
  ];
  const defaults=new Map(seed.map(([base,name,tick,type='COIN'])=>[base+'USDT.P',{base,name,tick,type}]));
  const category={COIN:'数字货币',EQUITY:'美股相关',COMMODITY:'黄金',HK_EQUITY:'港股相关'};
  function directory(info){
    if(!Array.isArray(info?.symbols))throw Error('合约目录格式异常');
    const result=new Map();
    for(const r of info.symbols){
      if(!r||r.status!=='TRADING'||r.quoteAsset!=='USDT'||typeof r.baseAsset!=='string'||
          !/^[A-Z0-9]{1,24}$/.test(r.baseAsset)||r.symbol!==r.baseAsset+'USDT'||r.pair!==r.symbol)continue;
      const type=r.underlyingType,id=r.symbol+'.P',base=r.baseAsset;
      const known=defaults.get(id);
      if(!Object.hasOwn(category,type)||known&&known.type!==type||type==='COMMODITY'&&base!=='XAU')continue;
      if(r.contractType!==(type==='COIN'?'PERPETUAL':'TRADIFI_PERPETUAL'))continue;
      if(!Array.isArray(r.filters))continue;
      const tick=Number(r.filters.find(f=>f?.filterType==='PRICE_FILTER')?.tickSize);
      if(!(tick>=1e-12&&tick<=1000))continue;
      result.set(id,{base,type,tick,name:known?.name||category[type]});
    }
    if(!result.size)throw Error('未取得可验证的 USDT 永续目录');
    return result;
  }
  function resolve(input,book){
    let text=input.trim().toUpperCase();
    if(['黄金','XAU/USD','XAUUSD','XAU_USD','GOLD/USD'].includes(text))text='XAUUSDT';
    if(text==='比特币')text='BTC';
    if(text==='以太坊')text='ETH';
    const equity=text.endsWith('.US');
    if(equity)text=text.slice(0,-3).replace(/^BRK[.-]B$/,'BRKB');
    else text=text.replace(/\.P$/,'').replace(/\/USDT$/,'USDT');
    if(!/^[A-Z0-9]{1,28}$/.test(text))return null;
    const key=text+(text.endsWith('USDT')&&!equity?'':'USDT')+'.P';
    const spec=book.get(key);
    return spec&&(!equity||spec.type==='EQUITY')?key:null;
  }
  return {defaults,category,directory,resolve};
})();
