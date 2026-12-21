import {test} from 'node:test';
import assert from 'node:assert/strict';
import './instruments.js';
const {defaults,directory,resolve}=AtlasInstruments;
const row=(base,type='EQUITY')=>({symbol:base+'USDT',pair:base+'USDT',baseAsset:base,quoteAsset:'USDT',status:'TRADING',
  underlyingType:type,contractType:type==='COIN'?'PERPETUAL':'TRADIFI_PERPETUAL',filters:[{filterType:'PRICE_FILTER',tickSize:'0.001'}]});
test('contract aliases keep the market explicit and the original watchlist intact',()=>{
  assert.equal(defaults.size,25);
  for(const key of ['SOXL','PONS','MU','MINIMAX','MON','BTW','MRNA','XAU','INTC','NVDA','ZHIPU','BTC','CRCL'])
    assert.equal(resolve(key+'USDT',defaults),key+'USDT.P');
  for(const [s,key] of [['BTC/USDT','BTC'],['nvda.us','NVDA'],['XAU/USD','XAU'],['黄金','XAU'],['ETH','ETH'],['aapl.us','AAPL'],['SOLUSDT.P','SOL']])
    assert.equal(resolve(s,defaults),key+'USDT.P');
  for(const s of ['BTC.US','XAU.US','MON.US','MINIMAX.US','700.HK','FAKE.US','<bad>','ETHBTC','BTCUSDT_270325'])
    assert.equal(resolve(s,defaults),null);
});
test('discover only active USDT perpetuals with matching pair, class and tick',()=>{
  const d=directory({symbols:[row('BRKB'),row('ADA','COIN'),row('XAU','COMMODITY'),row('AAA','CN_EQUITY'),row('BAD','FX'),
    row('BTC','EQUITY'),row('XAG','COMMODITY'),row('X<Y'),{...row('ABC'),pair:'DEFUSDT'},{...row('AB'),quoteAsset:'USDC'},
    {...row('E'),status:'SETTLING'},{...row('XYZ'),filters:[]},{...row('AC'),contractType:'CURRENT_QUARTER'}]});
  assert.deepEqual([...d.keys()],['BRKBUSDT.P','ADAUSDT.P','XAUUSDT.P']);
  assert.equal(resolve('BRK.B.US',d),'BRKBUSDT.P');
  assert.equal(d.get('ADAUSDT.P').tick,.001);
  assert.equal(resolve('ADA.US',d),null);
  assert.throws(()=>directory({symbols:[]}));
});
