# v0.4 选源与实测 · 2026-12-18

目标是个人只读看盘。每条链路独立标明来源、时间、刷新方式与失效状态。Web 演示默认示例，连接后由访问者浏览器直连，在允许的地区和用途下使用。网页返回 200 或支持跨域都不能证明有公开转发许可。不要把凭据放进前端。未领取 Key，未开通付费行情，未接入下单接口。

## 可选官方来源

- [同花顺 Financial-API](https://github.com/Hithink-Tech-Org/Financial-API/blob/c9ab78f/docs/api/a-share/prices.md) 的公开 REST 契约支持 A 股批量行情快照及日周月历史。单只历史端点仅日线。新增 hithink.py 使用批量历史，明确不复权。股票全代码取自输入，不推测交易所。按权限在本机配置 HITHINK_API_KEY 环境变量后启动 server.py。`GET /api/hithink?symbols=600519.SH,300750.SZ` 和 `GET /api/hithink?symbol=600519.SH&frame=1d` 仅在本机工作。时间为批次就绪时间，不能当作单股最近成交时刻。快照上限 20 个自选，末根历史柱保守排除。已验证模拟响应，未使用真实 Key。账户与权限见[官方说明](https://github.com/Hithink-Tech-Org/Financial-API/blob/main/docs/api/README.md)。
- [东方财富妙想 MCP](https://github.com/ai-eastmoney/EastmoneyMCP) 与 [Skills](https://github.com/ai-eastmoney/EastmoneySkills) 提供研究、公告、指标和检索能力。没有从已核对的接入文档确认稳定的逐笔推送契约或面向公众再分发权。保留为复盘候选，不将自然语言查询挂在逐笔数据流上。不承诺限免名额。
- [长桥](https://open.longbridge.com/zh-CN/docs/quote/subscribe/overview) 与 [富途](https://openapi.futunn.com/futu-api-doc/quote/sub.html) 均有行情订阅接口，需分别核对地区、账户与盘口权限。当前长桥本机服务返回历史快照。miniQMT 依赖券商环境，暂不作为 Mac 浏览器的直接来源。
- [AKShare](https://akshare.akfamily.xyz/data/stock/stock.html)、adata、efinance、OpenBB 是聚合候选。聚合层不能替代上游授权。BaoStock、Tushare、Qlib 离线包、SEC 和 FRED 适合历史或研究。在高频主链路中不使用这些来源，亦未将 iFinD 或 Wind 视为免费。
