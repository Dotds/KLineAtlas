# 行情接口与使用边界

## 浏览器数据层

载入 feeds.js 后可使用 AtlasFeed。所有时间是 UTC 毫秒，柱时间 t 指开盘时刻，o、h、l、c 为有限正数，v 为非负数或 null，closed 表示已收盘。交易所日历和交易对是数据序列的一部分，不能将不同来源混接。

- connect(pair, frame, listener) 先加载 Binance 现货最多 500 根原生 K 线，再接收同币对、同周期推送。返回停止函数。只对已收盘的连续数据计算确认事件。
- 首屏载入、历史就绪、推送中、暂停分别为 loading、history、stream、paused。出现缺口、消息太旧或 16 秒未收到新消息时关闭连接，经带抖动的退避重新请求历史，最长间隔约 30 秒。不会自行更换交易场所。
- gold() 读取 Gold API 的 XAU 美元快照。31 秒内复用请求。报价年龄超过一分钟标为过期。离散报价不做 OHLC 分析。
- parseCSV(text) 在浏览器本地解析最多 5000 根已收盘柱，时间严格递增。表头为 time,open,high,low,close,volume，volume 可缺。时间必须带时区或为 13 位时间戳。交易日历、复权、周期一致性由文件提供者核对。

## 验证

Node.js 22+ 运行 `node --test feeds.test.mjs`。需要联网核对实际响应时，安装 Python 3.11+，运行 `python3 smoke.py`。该脚本只检查 REST 响应和解析，不在日志中记录报价。WebSocket 采样见 [测试说明](TESTING.md)。目标网络的可访问性、CORS、时钟误差和数据权限均会影响结果。

## 数据权利

公开网页默认只提供本地示例及本地导入。只在允许的地区和用途下主动连接。授权个人访问不意味着可转发给访客，见 [PRD 的来源清单](PRD.md) 和 [Binance 公共数据说明](https://github.com/binance/binance-spot-api-docs/blob/master/faqs/market_data_only.md)、[Gold API 说明](https://gold-api.com/faqs)。

## 个人电脑上的股票和黄金服务

Python 3.11+。在仓库根目录运行 `python3 server.py`，浏览器打开 <http://127.0.0.1:8080>。服务启动前按需从本机密码管理工具向进程提供以下环境变量。没有任何一项是试用示例、CSV 或公开现货数据的前置条件。不要在仓库、截图、网页、Issue、命令历史中写入密钥。本机服务没有多用户身份校验，不应通过公网代理、隧道或容器端口对外开放。

| 来源 | 需要的配置 | 路径和口径 |
|---|---|---|
| Longbridge | 在虚拟环境中安装 `python3 -m pip install -r requirements-stock.txt`。设置 LONGBRIDGE_APP_KEY、LONGBRIDGE_APP_SECRET、LONGBRIDGE_ACCESS_TOKEN | 仅调用 QuoteContext.candlesticks。例 AAPL.US、700.HK、600519.SH、300750.SZ。盘中时段、未复权，按时间排序。末根缺少终态标识，一律按未确认处理，包括休市时。权限、延迟和可用周期以账户为准。 |
| OANDA Practice | 设置 OANDA_ACCOUNT_ID、OANDA_PRACTICE_TOKEN | 只请求 XAU_USD 的中间价蜡烛，取 complete 标志，不显示成交量。与 Gold API 是不同口径，不拼接历史。 |

同源 GET `/api/bars?symbol=700.HK&frame=15m` 返回 symbol、frame、rows，行规范同上。支持 1m、5m、15m、30m、1h、4h、1d、1w、1M，分时复用 1m。请求最多 500 根，不自动轮询。400 为参数错误，403 为非本机来源，429 为忙，502 为上游报错或数据无效，503 为缺少环境配置或依赖。不会返回第三方错误原文。

[Longbridge API](https://open.longbridge.com/zh-CN/docs/quote/pull/candlestick) · [OANDA 账户行情](https://developer.oanda.com/rest-live-v20/pricing-ep/) · [OANDA K 线字段](https://developer.oanda.com/rest-live-v20/instrument-df/)

目前已核对 Longbridge 5.7.0 的导入、函数签名和枚举，并用构造响应验证两套服务。实盘权限、不同系统时区、交易日历、除权跳空与延迟需在使用者的授权环境中复测。用官方终端逐项核对市场、首末时间、价格、已收盘状态后再作研究。
