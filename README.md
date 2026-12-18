# 烛图 · KLineAtlas

**v0.5.0-alpha.1**　轻量的多市场 K 线分析与回放工具。点击一个突破，看清它在哪根柱得到确认、量能如何、何时失效。图表、计算与本地导入均在浏览器完成，无前端依赖。

[直接下载单文件 HTML](https://github.com/Dotds/KLineAtlas/raw/refs/heads/main/KLineAtlas.html) · [静态网站 ZIP](https://github.com/Dotds/KLineAtlas/raw/refs/heads/main/KLineAtlas-web.zip) · [完整交付记录](DELIVERY.md) · [产品需求 PDF](KLineAtlas-PRD-v0.1.pdf) · [MIT](LICENSE)

## 打开即看实时行情

1. 默认打开 **BTCUSDT 永续 · 15 分钟**。左侧「全部市场」切换到「USDT 永续」可查看全部 13 个合约。窄屏用图表标题旁的下拉框切换。直接输入 NVDAUSDT 打开永续，输入 NVDA.US 查看股票，BTC/USDT 和 ETH/USDT 现货独立列出。
2. 查看主图上方的成交价、标记价、指数价、资金费率和结算时间。「盘口」展示五档与聚合成交。「预警」可设置一次性目标价。支撑、压力、放量突破与结构失效以当前图表为准。
3. 在「多屏」选择 2、4 或 6 图，共用一个周期。选择合约或展开单图。进入「信号筛选」可定位当前标的的历史事件，回看会暂停实时行情，点「重新连接」恢复。
4. 「添加品种」可另加最多 50 个代码，例 MSFT.US、600519.SH、700.HK 或 SOLUSDT。导入自有 CSV 后只处理文件内容。格式为 `time,open,high,low,close,volume`，时间需含时区，最多 5000 根已收盘柱。

页面启动后浏览器会直接向对应来源请求内置和本机保存的自选行情。请在相应服务允许的地区和用途下使用。离线或无权限时可分析自己的 CSV。已移除示例行情入口、模拟走势和断线替代数据。原型与自动化测试样本只在仓库内保留。

## USDT 永续合约

| 类别 | 合约 |
|---|---|
| 加密资产 | BTCUSDT、PONSUSDT、MONUSDT、BTWUSDT |
| 黄金 | XAUUSDT |
| 美股及 ETF 相关 | SOXLUSDT、MUUSDT、MRNAUSDT、INTCUSDT、NVDAUSDT、CRCLUSDT |
| 港股相关 | MINIMAXUSDT、ZHIPUUSDT |

[合约行情说明](PERPETUALS.md) · [实测与局限](TESTING.md) · [其他市场选源](SOURCES.md)

## 行情与适用范围

| 来源 | 当前可用能力 | 限制 |
|---|---|---|
| Binance 永续 | 13 个合约的行情、最多 499 根原生历史与 K 线推送、五档和聚合成交 | 公开只读，要求能够直连交易所，断线时等待重连或显示有时间标识的快照 |
| Binance 现货 | 最多 500 根历史、K 线推送、自选报价、主图五档与逐笔 | 网络、地区和使用许可决定可用性。中断时暂停并回补 |
| 腾讯网页参考 | 沪深、港美股快照与日周月，沪深另有分钟图与有效盘口 | 可能延迟、限流或中断。曾出现 HTTP 501 |
| 同花顺 Financial-API | 本机沪深批量快照与日周月历史 | 需要 Key 和对应权限，仅测了模拟响应 |
| Gold API | XAU 美元快照，有时间戳 | 单点报价不生成 K 线 |
| Longbridge 与 OANDA Practice | 本机按需读取股票或黄金历史 K 线 | 需自有账户和权限。已测模拟响应，待实账联调 |
| CSV | 任意市场按原始周期分析 | 交易日、复权与数据质量由提供者核对 |

在来源支持的周期内，分时取 1 分钟收盘折线，另有 1、5、15、30 分钟、1、4 小时、日、周、月 K。外部筛选仅分析当前序列。时间统一显示 UTC。日周月股票日期以来源日历为准，分钟柱标在起点，半透明柱未确认。图表支持缩放、回放、均线、成交量和图层开关。永续按逐个核验的价格步长计算，其他品种暂按 0.01 估算。

## 运行与开发

下载仓库或克隆后，在根目录执行以下命令。推荐 Python 3.12，测试使用 Node.js 22 或更高版本。普通使用直接打开 index.html 也可以。

```sh
python3 server.py
```

访问 <http://127.0.0.1:8080>。有账户权限时参阅 [数据接口与本机配置](DATA.md)。静态部署只需解压 KLineAtlas-web.zip 到站点根目录，保持相对路径。请勿在公网暴露本机网关。

```sh
node --test *.test.mjs
node check.mjs
python3 probe.py test
python3 -m unittest -v
python3 build.py --check
```

改动静态文件后用 `python3 build.py` 重新生成 HTML、ZIP 与 SHA256SUMS。项目迭代保留 [最初 PRD](PRD.md)、[原型](prototype-v0.1.html) 和 [测试记录](TESTING.md)。问题报告请包含市场、代码、周期、时区、回放位置与期望行为。严禁在提交与 Issue 中附带账户、密钥或未授权行情。

仅供技术研究，信号随来源和计算窗口变化，不构成投资建议。MIT 覆盖原创代码和文档，第三方数据的展示与转发受各自许可约束。

## 项目维护

[部署与回滚](RUNBOOK.md) · [版本记录](CHANGELOG.md) · [贡献说明](CONTRIBUTING.md) · [自动化检查](https://github.com/Dotds/KLineAtlas/actions) · [需求正文](PRD.md) · [可编辑设计源](design-source-v0.1.zip)
