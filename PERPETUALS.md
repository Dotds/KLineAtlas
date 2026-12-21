# USDT 永续合约行情

内置 25 个 Binance USDⓈ-M 永续合约，其他支持品种从[交易所目录](ROUTING.md)选择。仅使用公开只读行情，页面不读取账户或持仓，也不修改杠杆。标的选择指向合约最新成交价。标记价、指数价与资金费率单列显示。原生沪深、港股代码继续走独立股票接口。

| 代码（均以 USDT 结尾） | 交易所类别 | 最小价格步长 |
|---|---|---|
| BTC | PERPETUAL | 0.1 |
| ETH、SOL、BNB | PERPETUAL | 0.01 |
| DOGE | PERPETUAL | 0.00001 |
| XRP、PONS、BTW | PERPETUAL | 0.0001 |
| MON | PERPETUAL | 0.000001 |
| SOXL、MU、MRNA、INTC、NVDA、CRCL | TRADIFI_PERPETUAL | 0.01 |
| AAPL、TSLA、MSFT、AMZN、META、AMD、GOOGL | TRADIFI_PERPETUAL | 0.01 |
| MINIMAX、ZHIPU | TRADIFI_PERPETUAL | 0.01 |
| XAU | TRADIFI_PERPETUAL | 0.01 |

## 数据路径

- 行情源为 [币安 USDⓈ-M 合约](https://developers.binance.com/docs/derivatives/usds-margined-futures/market-data/rest-api/Exchange-Information)。内部代码带 `.P`，只有连接永续域名时才转为交易所原代码。表中为出厂步长，成功加载目录后按交易所 PRICE_FILTER 更新。没有跨场所回退。
- 通过 `fapi.binance.com/fapi/v1/` 的 `ticker/24hr` 获取初始快照。使用 `klines` 读取当前周期最近 499 根以内的原生蜡烛，连续性和已收盘状态按历史与增量分别核对。
- [市场流](https://developers.binance.com/docs/derivatives/usds-margined-futures/websocket-market-streams) 使用 `fstream.binance.com/market` 订阅 miniTicker、kline、markPrice 与 aggTrade。五档走 `fstream.binance.com/public` 的 depth5。合约成交按交易所聚合口径显示。标记价不补入成交价图表。
- 历史与推送出现缺口时暂停确认并退避重载，过期报价不会触发到价提醒。相同币对在不同市场可能价格不同。网络、来源服务、地区及数据使用权限会影响可用性，不提供延迟保证。
- 在允许访问的环境运行 `python3 check_perps.py`，需要 Node.js 22+、Python 3.11+ 及 websockets 16。只输出数量。`node --test perps.test.mjs` 使用独立离线样本。
