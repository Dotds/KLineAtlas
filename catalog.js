'use strict';
globalThis.AtlasCatalog=(()=>{
  const markets=['全部市场','数字货币','美股合约','黄金','A 股','港股','USDT 永续'];
  const periods=['分时','1分','5分','15分','30分','1时','4时','日K','周K','月K'];
  const symbols=['600519.SH','700.HK','300750.SZ','9988.HK'];
  const assets=[
    ['600519','贵州茅台',4,'CNY','上交所'],['00700','腾讯控股',5,'HKD','港交所'],
    ['300750','宁德时代',4,'CNY','深交所'],['09988','阿里巴巴',5,'HKD','港交所']
  ];
  const start=symbols.length;
  function append(key,spec){
    const market={COIN:1,EQUITY:2,COMMODITY:3,HK_EQUITY:5}[spec.type];
    assets.push([AtlasPerps.pair(key),spec.name,market,'USDT','Binance 永续']);
    return symbols.push(key)-1;
  }
  for(const [key,spec] of AtlasPerps.contracts)append(key,spec);
  const base=symbols.length,order=()=>[...symbols.keys()].sort((i,j)=>+(i<start)-+(j<start));
  const matches=(i,scope)=>!scope||(scope===6?AtlasPerps.has(symbols[i]):assets[i][2]===scope);
  return {markets,periods,symbols,assets,start,base,order,append,matches};
})();
