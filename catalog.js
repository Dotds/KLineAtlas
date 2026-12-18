'use strict';
globalThis.AtlasCatalog=(()=>{
  const markets=['全部市场','加密现货','美股','黄金','A 股','港股','USDT 永续'];
  const periods=['分时','1分','5分','15分','30分','1时','4时','日K','周K','月K'];
  const symbols=['BTCUSDT','NVDA.US','XAU_USD','600519.SH','700.HK','AAPL.US','300750.SZ','9988.HK','ETHUSDT'];
  const assets=[
    ['BTC/USDT','比特币现货',1,'USDT','Binance 现货'],
    ['NVDA','英伟达',2,'USD','NASDAQ'],
    ['XAU/USD','现货黄金',3,'USD','参考报价'],
    ['600519','贵州茅台',4,'CNY','上交所'],
    ['00700','腾讯控股',5,'HKD','港交所'],
    ['AAPL','苹果',2,'USD','NASDAQ'],
    ['300750','宁德时代',4,'CNY','深交所'],
    ['09988','阿里巴巴',5,'HKD','港交所'],
    ['ETH/USDT','以太坊现货',1,'USDT','Binance 现货']
  ];
  const start=symbols.length;
  for(const [s,{name}] of AtlasPerps.contracts){
    assets.push([AtlasPerps.pair(s),name,6,'USDT','Binance 永续']);
    symbols.push(s);
  }
  const base=symbols.length,order=()=>[...symbols.keys()].sort((i,j)=>+(i<start)-+(j<start));
  return {markets,periods,symbols,assets,start,base,order};
})();
