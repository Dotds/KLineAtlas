# 烛图 · KLineAtlas

**烛图 0.10.0-alpha.41**　[只读持仓与做 T](okx/README.md) · [虚拟机部署和邮件](vm/README.md) · [信号规则](preview/T-SIGNALS.md)

| 使用方式 | 功能 | 入口 |
| --- | --- | --- |
| 静态工作台 | 公开行情、复盘、前台提醒，无账户访问 | [启动指南](preview/README.md) |
| 本机只读版 | OKX USDT 永续多仓，收盘后观察减仓和接回条件 | [安装依赖](okx/README.md) 后运行 `preview/启动烛图做T.command` |
| Linux 虚拟机版 | 后台监测、记录持久化、QQ 邮箱投递及状态查询 | `python3.12 vm/package-release.py` 生成 [安装包](vm/README.md) |

只读版和虚拟机版均不下单。请将密钥、授权码、私人数据和部署状态保存在仓库外。首次运行请分别核对行情时间、持仓同步和投递状态。旧版浏览器本地规则需要在虚拟机页面重新设置。

**看盘工作台 0.10.0-alpha.40 · 个人体验**　[下载独立部署包](https://github.com/Dotds/KLineAtlas/raw/refs/heads/main/preview/KLineAtlas-Desk.zip) · [快速启动与数据口径](preview/README.md) · [本轮需求及后续迭代](preview/ROADMAP.md)

新增[共振订阅与站内消息](preview/README.md#共振订阅与站内消息)。展开雷达中的币安永续合约，点「订阅共振」，选区域和变化条件后保存。每次 15 分钟收盘后对照 15 分钟、1 小时和 4 小时，首次只记录基准。点「提醒」可看变化前后的周期、确认时刻和原始触点。个人体验仅前台运行，账户版需要独立部署提醒进程。

「共振雷达」支持整组扫描。从主图下方或「筛选」打开，选择自选组，点「扫描自选」。一次核对最多 100 个品种，可筛选有变化、三周期或距共振区 1% 内的标的。展开结果核对来源，查看 K 线或预填价格提醒。手动开启的跟踪只在当前面板前台生效。

「多周期共振」用于核对单一品种。从主图下方打开，查看同一标的 15 分钟、1 小时和 4 小时已收盘 K 线的支撑与压力。点重合区域下的周期，可看那段区域的两个原始触点。主图最多标最近的一段支撑和一段压力。历史光标同步截断三个周期，缺数据时暂停标注。

「信号复盘」保留逐根回看功能。在主图下方选择信号方向和量比，再点「回看确认」，可以逐根检验之后 10 根收盘柱并直接定位首次失效。当前查看时点和每次统计使用的数据版本均可核对。仅完整观察窗进入分母，统计描述历史结构，不能直接换算为收益。

将 ZIP 解压到独立目录，通过本机 HTTP 或 HTTPS 使用。自选支持中文搜索、方向键切换和币安永续 24 小时涨跌排序。「解读」展示当前查看时点的最近有效支撑和压力。在最新行情点「设提醒」，核对目标价后保存。个人体验站仅在当前浏览器保存资料，后台或关页不会提醒。

**账户版 0.10.0-alpha.1 · 开发预览**　[安装与恢复](service/DEPLOY.md) · [十二版进展与待验项目](product/PROGRESS.md) · [测试记录](TESTING.md)

在 `/desk` 使用私人自选与分组、市场和品种授权、移动大图、画线指标、结构解读、跨组筛选、提醒与盲盘笔记。需独立部署 PostgreSQL、OIDC 及服务进程。没有站点许可的市场保持关闭。版本号对应可试用的账户基础，后续规划功能按验收进度开放。

## 个人版

**v0.7.0-alpha.1**　轻量的多市场 K 线分析与回放工具。点击一个突破，看清它在哪根柱得到确认、量能如何、何时失效。图表、计算与本地导入均在浏览器完成，无前端依赖。

[直接下载单文件 HTML](https://github.com/Dotds/KLineAtlas/raw/refs/heads/main/KLineAtlas.html) · [静态网站 ZIP](https://github.com/Dotds/KLineAtlas/raw/refs/heads/main/KLineAtlas-web.zip) · [完整交付记录](DELIVERY.md) · [产品需求 PDF](KLineAtlas-PRD-v0.1.pdf) · [MIT](LICENSE)

## 产品规划与接手

[产品规划 PDF](product/KLineAtlas-Plan.pdf) · [十二版产品路线图](product/README.md) · [下载产品交接包](https://github.com/Dotds/KLineAtlas/raw/refs/heads/main/product/KLineAtlas-Handoff.zip) · [最初能力盘点](product/BASELINE.md) · [角色与个人数据隔离设计](product/ACCESS.md)

个人版保存在当前浏览器。账户版从空自选开始，导入只在本人勾选并确认后执行。股票与永续合约使用不同来源及许可。

## 个人版看盘

1. 默认打开 **BTCUSDT 永续 · 15 分钟**。选择「数字货币」「美股合约」「黄金」或「USDT 永续」。输入 `ETH`、`XAU/USD`、`NVDA.US` 直接查看对应的币安 USDT 永续。窄屏可从图表标题旁切换。
2. 查看主图上方的成交价、标记价、指数价、资金费率和结算时间。「盘口」展示五档与聚合成交。「预警」可设置一次性目标价。支撑、压力、放量突破与结构失效以当前图表为准。
3. 在「多屏」选择 2、4 或 6 图，共用一个周期。选择合约或展开单图。进入「信号筛选」可定位当前标的的历史事件，回看会暂停实时行情，点「重新连接」恢复。
4. 「数据源 → 添加品种」可另外保存 50 个代码。例 `NFLX.US`、`603728`、`300750.SZ`、`700.HK`。目录数量以当次交易所核验为准。输入未覆盖的美股时不会拼接其他来源。
5. A 股免密钥查看沪深分时与 K 线。默认是腾讯参考快照，存在延迟。需要同花顺时按[本机接入说明](DATA.md)配置。
6. 导入自有 CSV 后只处理文件内容。格式为 `time,open,high,low,close,volume`，时间需含时区，最多 5000 根已收盘柱。

页面启动后浏览器会直接向对应来源请求内置和本机保存的自选行情。请在相应服务允许的地区和用途下使用。离线或无权限时可分析自己的 CSV。已移除示例行情入口、模拟走势和断线替代数据。原型与自动化测试样本只在仓库内保留。

## 读图

- 点「大图」隐藏自选和右侧解读。可在图内切换标的、周期和缩放，点「退出大图」或按 Esc 返回。手机横向滑动图表，电脑移动鼠标，十字线联动上方价量和均线。点图外返回最新一根。
- K 线使用实心红绿蜡烛，叠加 MA5、MA10、MA20、支撑压力和成交量。实色事件可点开查看依据和失效条件。虚框「暂」是未收盘观察。下方的「量价标注」可关闭盘中观察、高低点、均线交叉和放量倍数。
- 点「分时」查看蓝色成交价线和橙色累计均价。连续市场默认看最近 6 小时，用 ＋ / − 在 1、3、6、8 小时之间切换。股票按最新交易日展示。右侧涨跌以图内标明的前收、开盘或起点为基准，独立于标题的 24 小时涨跌。
- 开启图表回放后，分析只读取回放到的那一根。详见[图表操作与计算口径](CHARTS.md)。

## 25 个内置 USDT 永续合约

| 类别 | 合约 |
|---|---|
| 加密资产 | BTCUSDT、ETHUSDT、BNBUSDT、SOLUSDT、XRPUSDT、DOGEUSDT、PONSUSDT、MONUSDT、BTWUSDT |
| 黄金 | XAUUSDT |
| 美股及 ETF 相关 | SOXLUSDT、MUUSDT、MRNAUSDT、INTCUSDT、NVDAUSDT、CRCLUSDT、AAPLUSDT、MSFTUSDT、TSLAUSDT、AMZNUSDT、METAUSDT、AMDUSDT、GOOGLUSDT |
| 港股相关 | MINIMAXUSDT、ZHIPUUSDT |

**报价口径**　主图价格取合约最新成交，和现货、正股价格可能不同。旧版现货及正股目标价不会转给永续，请在新合约上重新设置。

[搜索与行情路由](ROUTING.md) · [合约行情说明](PERPETUALS.md) · [实测与局限](TESTING.md) · [其他市场选源](SOURCES.md)

## 行情与适用范围

| 来源 | 当前可用能力 | 限制 |
|---|---|---|
| Binance USDT 永续 | 动态目录、实时成交、最多 499 根原生历史与 K 线推送、五档、标记价和指数价 | 需能直连交易所。报价过期会标明，快照不参与合约到价提醒 |
| 腾讯网页参考 | 沪深、港股快照与日周月，沪深另有分钟图与有效盘口 | 可能延迟、限流或中断 |
| 同花顺 Financial-API | 本机沪深批量快照与日周月历史 | 需要 Key 和对应权限，仅测了模拟响应 |
| Longbridge | 本机按需读取沪深或港股历史 K 线 | 需自有账户和权限，待实账联调 |
| CSV | 任意市场按原始周期分析 | 交易日、复权与数据质量由提供者核对 |

在来源支持的周期内，分时取 1 分钟收盘折线，另有 1、5、15、30 分钟、1、4 小时、日、周、月 K。信号筛选仅分析当前序列。K 线、行情时间和事件记录使用 UTC，永续及沪深港分时轴使用 UTC+8。日周月股票日期以来源日历为准，分钟柱标在起点，半透明柱未确认。图表支持缩放、回放、均线、成交量和图层开关。永续按逐个核验的价格步长计算，其他品种暂按 0.01 估算。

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

## 统一版回归测试

在全新工作副本中使用 Node.js 22.12 以上、Python 3.12、OpenSSL 3 和 Bash 运行。无需真实账户、邮箱凭据或持仓。macOS 还会测试隐藏输入及取消配置。

```sh
npm ci --prefix okx --ignore-scripts --no-audit --no-fund
bash scripts/verify-release.sh
```

如果本机已安装 Chrome 且 Node 能加载 Playwright，追加 `--browser` 可覆盖本机做 T 和虚拟机邮件版的浏览器交互。账户版 PostgreSQL 和镜像验收由原有 GitHub Actions 单独运行。
