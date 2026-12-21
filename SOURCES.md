# v0.4 选源与实测 · 2026-12-18

> 这份选型记录保留当时的接口和限制。v0.7 的应用只从币安永续获取数字货币、黄金和美股相关行情。现行配置见[数据接口](DATA.md)和[合约路由](ROUTING.md)。

目标是个人只读看盘。每条链路独立标明来源、时间、刷新方式与失效状态。本页为 v0.4 的选型记录。v0.5 起浏览器自动直连，新增 [13 个 USDT 永续合约](PERPETUALS.md)，在允许的地区和用途下使用。网页返回 200 或支持跨域都不能证明有公开转发许可。不要把凭据放进前端。未领取 Key，未开通付费行情，未接入下单接口。

## 可选官方来源

- [同花顺 Financial-API](https://github.com/Hithink-Tech-Org/Financial-API/blob/c9ab78f/docs/api/a-share/prices.md) 的公开 REST 契约支持 A 股批量行情快照及日周月历史。单只历史端点仅日线。新增 hithink.py 使用批量历史，明确不复权。股票全代码取自输入，不推测交易所。按权限在本机配置 HITHINK_API_KEY 环境变量后启动 server.py。`GET /api/hithink?symbols=600519.SH,300750.SZ` 和 `GET /api/hithink?symbol=600519.SH&frame=1d` 仅在本机工作。时间为批次就绪时间，不能当作单股最近成交时刻。快照上限 20 个自选，末根历史柱保守排除。已验证模拟响应，未使用真实 Key。账户与权限见[官方说明](https://github.com/Hithink-Tech-Org/Financial-API/blob/main/docs/api/README.md)。
- [东方财富妙想 MCP](https://github.com/ai-eastmoney/EastmoneyMCP) 与 [Skills](https://github.com/ai-eastmoney/EastmoneySkills) 提供研究、公告、指标和检索能力。没有从已核对的接入文档确认稳定的逐笔推送契约或面向公众再分发权。保留为复盘候选，不将自然语言查询挂在逐笔数据流上。不承诺限免名额。
- [长桥](https://open.longbridge.com/zh-CN/docs/quote/subscribe/overview) 与 [富途](https://openapi.futunn.com/futu-api-doc/quote/sub.html) 均有行情订阅接口，需分别核对地区、账户与盘口权限。当前长桥本机服务返回历史快照。miniQMT 依赖券商环境，暂不作为 Mac 浏览器的直接来源。
- [AKShare](https://akshare.akfamily.xyz/data/stock/stock.html)、adata、efinance、OpenBB 是聚合候选。聚合层不能替代上游授权。BaoStock、Tushare、Qlib 离线包、SEC 和 FRED 适合历史或研究。在高频主链路中不使用这些来源，亦未将 iFinD 或 Wind 视为免费。

## 个人直连行情

- [Binance 现货](https://github.com/binance/binance-spot-api-docs/blob/master/web-socket-streams.md) 的 miniTicker 提供 24 小时参照价，depth5 为五档全量快照，trade 为逐笔成交。逐笔的买方为挂单方时标为主动卖出。仅保留最近成交，盘口用本机收到时间。K 线流分开校验和恢复。
- 参考 [easyquotation](https://github.com/shidenggui/easyquotation) 和 [Ashare](https://github.com/mpquant/Ashare) 的数据源选择，自行编写只读浏览器解析，直接向腾讯网页接口请求。不执行返回的脚本。报价代码按交易所检查，优先读取报价中的美股完整后缀，分钟标签按结束时刻减去周期。日周月按来源日期作 UTC 日历标识。最近柱不用于确认。A 股五档仅展示快照中有效的价格与数量，无法保证时效。沪深仅在有数据的时段提供分钟图，港美股仅请求日周月。显示的常规盘外与午休仅为星期和当地时钟估算，未推断特殊休市或半日市。
- [Gold API](https://gold-api.com/) 只使用 XAU 报价。没有对应 OHLC 时不会把报价伪造成蜡烛。
- Yahoo Chart 的 AAPL、0700.HK、600519.SS 三次抽样均为 HTTP 429。新浪 5 分钟样本未见浏览器跨域许可，未加入自动回退。

## 实测记录

2026-12-18 运行 `python3 check_sources.py`，需要 Node.js 22+、Python 3.11+ 和 websockets 16。该检查只记录数量，失败保留为非零退出码。相同代码的实际响应会变化。

| 测项 | 结果 |
|---|---|
| 腾讯批量快照 | 3 个市场均解析成功 |
| 沪股 600519 五分钟 | 150 根通过 OHLC 及排序验证 |
| 港股 700、苹果美股日线 | 首轮分别收到 151 和 150 行，后续出现 HTTP 501。仅供按需参考，无可用性保证 |
| 加密现货组合推送约九秒 | 836 笔成交、9 次五档快照、18 次行情更新通过解析 |

复测时三个市场再次全部返回，依次通过 150 根沪股五分钟、151 根港股日线、150 根美股日线和 3 个报价快照的校验。相同的组合订阅在该轮约 9 秒内解析出 1199 笔成交、9 次盘口、18 条报价。样本未保存原始成交或价格。

抽样使用开发环境网络。未证明长时间稳定、浏览器在各地可达或用户账户具备特定权限。任何数据源失败都不能用模拟价格补位。
