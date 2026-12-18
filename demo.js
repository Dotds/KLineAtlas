'use strict';
globalThis.AtlasDemo=(()=>{
const markets=['全部市场','加密','美股','黄金','A 股','港股'];
// Prototype fixtures are synthetic. They are deliberately independent per interval.
const assets=[
 ['BTC/USDT','比特币',1,96200,340,0,'USDT','Binance 现货','UTC'],
 ['NVDA','英伟达',2,132,1.28,1,'USD','NASDAQ','纽约'],
 ['XAU/USD','现货黄金',3,2632,4.55,2,'USD','参考报价','UTC'],
 ['600519','贵州茅台',4,1450,6.4,0,'CNY','上交所','上海'],
 ['00700','腾讯控股',5,398,3.75,2,'HKD','港交所','香港'],
 ['AAPL','苹果',2,218,1.5,0,'USD','NASDAQ','纽约'],
 ['300750','宁德时代',4,248,2.83,1,'CNY','深交所','深圳'],
 ['09988','阿里巴巴',5,85,1.21,0,'HKD','港交所','香港'],
 ['ETH/USDT','以太坊',1,3470,20,2,'USDT','Binance 现货','UTC']
];
const periods=['分时','1分','5分','15分','30分','1时','4时','日K','周K','月K'];
const modes=['回踩守住','跌回区间','区间震荡'];
const round=x=>Math.round(x*100)/100;
function make(i,p,m){
 const [, ,market,base,step]=assets[i],u=step*[.29,.32,.64,1,1.27,1.6,2,2.35,3.2,3.8][p];
 let seed=811+i*349+p*17;
 function rnd(){seed=seed*16807%2147483647;return seed/2147483647}
 const nodes=[[0,3.3],[4,4.4],[8,2.7],[12,.42],[16,2.81],[18,2.2],[24,5.59],[26,4.9],[30,3.2],[32,3.84],[36,.38],[39,1.5],[43,3.9],[45,3.05],[50,5.65],[52,4.46],[55,3.12],[58,3.8],[61,2.7],[63,4.19],[65,5.45]];
 if(m===2)nodes.push([66,5.48],[70,3.85],[74,4.48],[79,2.18]);
 else nodes.push([66,6.92],[69,7.95],[71,6.9],...(m===1?[[72,5.42],[75,3.19],[77,3.52],[79,1.05]]:[[72,6.63],[75,7.87],[77,7.3],[79,8.45]]));
 let prev=3.7,rows=[],k=1;
 for(let t=0;t<80;t++){
  if(t>nodes[k][0])k++;
  const [x,a]=nodes[k-1],[z,b]=nodes[k];
  const c=a+(b-a)*(t-x)/(z-x)+(t===z||t===0?0:(rnd()-.5)*.87);
  const o=prev+(rnd()-.5)*.33;
  let h=Math.max(c,o)+.09+rnd()*.39,l=Math.min(c,o)-.08-rnd()*.43;
  if(t<66||m===2){h=Math.min(h,5.97);l=Math.max(.04,l)}
  if(t===12||t===36)l=t===12?0:.03;
  if(t===24||t===50)h=t===24?6.04:5.98;
  if(t===72&&m===0)l=6.02;
  if(t>66&&t<72&&m!==2)l=Math.max(l,6.3);
  let vol=Math.floor(58+58*rnd()+Math.abs(o-c)*20);
  if(t===66&&m!==2)vol=213;
  if(t===72&&m===0)vol=64;
  const price=v=>round(base+u*v);
  rows.push({o:price(o),c:price(c),h:price(Math.max(h,o,c)),l:price(Math.min(l,o,c)),vol:market===3?null:vol});
  prev=c;
 }
 const steps=[1,1,5,15,30,60,240,1440,10080];
 return rows.map(({o,h,l,c,vol:v},k)=>({o,h,l,c,v,closed:true,
    t:p===9?Date.UTC(2019,k,1):Date.UTC(2026,10,2,0,0)-(79-k)*60000*steps[p]}));
}
const symbols=['BTCUSDT','NVDA.US','XAU_USD','600519.SH','700.HK','AAPL.US','300750.SZ','9988.HK','ETHUSDT'];
return {make,markets,assets,periods,modes,symbols};
})();
