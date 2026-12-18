# 版本记录

## v0.6.0-alpha.1 · 2026-12-19

- 调整主图宽高和默认蜡烛密度。增加大图模式、触屏查价和随行情更新保持位置的十字线。报价及合约信息压缩在图表上方。
- 分时图改用对称价格与涨幅双轴，并显示累计均价、成交量和交易时段。连续市场提供四档窗口，沪深按交易日压缩午休。均价估算显示 ≈。
- 实时计算压力、支撑、回踩与反抽、近 20 根高低、量能、均线和影线形态。未收盘观察可撤回，不写入收盘事件记录。可单独开关图层。参见[计算口径](CHARTS.md)。
- 新增 studies.js，部署时同时更新 [13 个静态文件](RUNBOOK.md)。单文件和 ZIP 仍然没有前端依赖及演示行情。

## v0.5.0-alpha.1 · 2026-12-18

- 默认 BTCUSDT 永续，启动时自动直连。移除示例行情、模拟场景入口及发布包内的示例数据。CSV 与历史回看保留。
- 新增 [13 个 USDT 永续](PERPETUALS.md)，支持自选、资金费率、标记价格、指数价格、五档、聚合成交、预警与多屏。现货和永续独立标识。
- 交易所最小价格步长用于永续结构分析。未收盘时复用已确认的分析，主图聚合成交更新时保持最新价，忽略迟到的旧报价。
- 私人静态站需允许连接 fapi.binance.com 与 fstream.binance.com，见 [部署手册](RUNBOOK.md)。

## v0.4.0-alpha.1 · 2026-12-18

- 观察列表增加多标的行情、涨跌闪动、盘外、过期、中断和报价时间。主图与多屏单独校验 K 线。
- 新增加密现货五档与逐笔、沪深盘口快照、沪深分钟图、港美股日周月，详见 [来源说明和局限](SOURCES.md)。
- 新增同花顺本机只读接口，支持 A 股批量快照及日周月历史。尚未使用真实 Key 测试。
- 新增到价、靠近关键区域和收盘结构提醒，支持 2、4、6 图。冻结回放会清空盘口并暂停行情订阅。
- 静态包现有 12 个文件。运行手册已同步更新。原型、旧验收记录和版本历史保留。

## v0.3.0-alpha.1 · 2026-12-18

首个可运行的网页预览版，合并原计划中的数据层与规则验证阶段。只读，无交易、下单或资金接口。原始需求中面向生产的行情可靠性指标仍待验收。

- [929c5a1](https://github.com/Dotds/KLineAtlas/commit/929c5a1) 加密现货历史与推送、黄金快照、断流处理、CSV 导入与校验。
- [d789e76](https://github.com/Dotds/KLineAtlas/commit/d789e76) 支撑、压力、突破、跌破、回踩、反抽、失效与到期，逐根验证。
- [e812e9c](https://github.com/Dotds/KLineAtlas/commit/e812e9c) SVG 图表、量能、均线、缩放窗口和图层。
- [fbe97e4](https://github.com/Dotds/KLineAtlas/commit/fbe97e4) 工作台、筛选、数据源、回放、价格证据和失效说明。
- [547c7c9](https://github.com/Dotds/KLineAtlas/commit/547c7c9) 可选 Longbridge 与 OANDA Practice 本机历史服务。
- [593fdbf](https://github.com/Dotds/KLineAtlas/commit/593fdbf) 自包含页面、静态 ZIP、校验清单和构建脚本。
- [06f653c](https://github.com/Dotds/KLineAtlas/commit/06f653c) 增加每次推送和 PR 的自动化检查。

当前限制见 [验收记录](TESTING.md)。部署和回滚见 [运行手册](RUNBOOK.md)，参与开发见 [贡献说明](CONTRIBUTING.md)。

## v0.1 · 2026-12-18

- [664e013](https://github.com/Dotds/KLineAtlas/commit/664e013) 需求、四张原型图、九个可切换样本与行情探测脚本。
- [f887923](https://github.com/Dotds/KLineAtlas/commit/f887923) 归档 PDF、评审页面、原始交互稿、可编辑设计源和初版测试资料。
