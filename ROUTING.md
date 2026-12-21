# 行情路由与价格口径

数字货币、黄金及美股相关标的使用 Binance USDⓈ-M 的 USDT 永续合约。标题、图表、盘口、预警都使用明确的合约代码。合约成交价以 USDT 计价，和对应股票、黄金现货或币币现货可能存在价差。标记价格和指数价格单列。交易时段、休市期间的价格发现和资金费率也可能与底层资产不同。

- 目录来自 `GET https://fapi.binance.com/fapi/v1/exchangeInfo`。按状态、报价资产、合约种类、标的类别、合约代码和价格步长筛选。仅接受 TRADING、USDT 和对应的 PERPETUAL 或 TRADIFI_PERPETUAL。
- [代码与内置清单](instruments.js)保留截图中的 13 个合约，总计 25 个常用品种。股票后缀 .US 只匹配 EQUITY，防止把同名币种认作美股。XAU/USD 是 XAUUSDT 永续的搜索别名。只有明确匹配的合约才可以加入，未覆盖的标的不切换到第三方价格。
- 原生沪深、港股代码继续独立处理。美股合约和数字货币合约不会共用旧版正股及现货的目标价提醒。
- [币安传统资产合约说明](https://www.binance.com/en/support/faq/detail/1b88e951ee42414396b0c3a86ba4be4f)
