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
