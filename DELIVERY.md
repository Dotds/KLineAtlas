# 烛图交付记录

## 0.10.0-alpha.41 · 统一发布

以完整的 main 分支为源码发布单位。复审的 SHA-256 清单只覆盖相对上一个 main 的变更文件。构建依赖仓库内已有的共用行情代码、测试与产品资料。请从完整工作副本按 [README](README.md) 运行回归。VM 安装包和浏览器静态包均不携带个人配置。


## 个人工作台 0.10.0-alpha.39 · 实时行情与断线恢复 · 本地候选版

[开发基线 alpha.38](https://github.com/Dotds/KLineAtlas/commit/5bbb6528e97d904630bdf94b7a59f5150c6675c7) · [验收条件](preview/ROADMAP.md) · [体验包](preview/KLineAtlas-Desk.zip) · [本机包](preview/KLineAtlas-CN.zip) · [校验清单](preview/SHA256SUMS)

- 2026-12-29 修复慢快照和重连让币安未收盘 K 线回退的问题。缺少上一根收盘确认时先回补，失败则保留缺口提示。断开时不再把旧成交标成恢复推送。
- 个人版固定价格提醒在网络或服务端临时故障时，核对等待期间收到的新成交。显式拒绝、限流、无效数据及过期成交仍沿用暂停策略。
- 回归用例见 [图表与重连](workbench.test.mjs) 和 [个人版价格提醒](preview/local.test.mjs)。运行方法见[个人版说明](preview/README.md)。涉及共用图表前端，未部署正式账户或覆盖线上体验站。无存储迁移，可回退至基线版本的静态包。

## 个人工作台 0.10.0-alpha.38 · 复盘日历与盲盘原稿

[实现与测试](https://github.com/Dotds/KLineAtlas/commit/e76c9fd2f72c8d325812a4600fa83d95903c8881) · [验收条件](preview/ROADMAP.md) · [两个部署包和校验清单](https://github.com/Dotds/KLineAtlas/commit/3d005bca12d1bc9d36dc52e54c7e4b2e0912f5f4)

- 2026-12-29 修复复盘日历连续选择笔记时打开旧回放、原稿保存结果关联到其他回放的问题。锁定前核对末柱和截止时间。缺少版本的笔记保留文字，离开日历后补记或删除的响应不会重新打开日历。
- [七项回归](preview/local.test.mjs)在上一版静态包均失败，修复后通过。覆盖查询顺序、筛选、锁定、权限缺失、历史未加载、原稿关联及日历关闭。检出范围内 204 项 Node、6 项 Python 测试通过，静态包解压复测 190 项通过。两个部署包均逐文件核对并通过 SHA-256 校验。
- 共用前端有改动，仅部署个人体验版。隔离测试未连接交易所或正式账户。可用上一版静态包回退，无存储迁移。

## 个人工作台 0.10.0-alpha.37 · 盲盘揭晓逐区间显示结果

[实现与测试](https://github.com/Dotds/KLineAtlas/commit/f5e403cbe3c3ab427f21cd6d1763a4f879680fef) · [验收条件](preview/ROADMAP.md) · [两个部署包和校验清单](https://github.com/Dotds/KLineAtlas/commit/8168134ddce369db24345c222d78c015d851f434)

- 2026-12-29 修复盲盘揭晓把同一根柱确认的多个区域混在一起的问题。按原始证据逐条核对，列出确认时间、区间、回踩或反抽、首个失效位置及观察进度。历史修订后不能复现原信号时标记待核。
- [六项回归](preview/local.test.mjs)在上一版静态包均失败，修复后通过。覆盖同刻突破和跌破各两个区域、滚动窗口、历史修订、缺柱、未满窗和第 10 根失效。检出范围内 197 项 Node、6 项 Python 测试通过，静态包解压复测 183 项通过。两个部署包均逐文件核对并通过 SHA-256 校验。
- 调整共用前端的揭晓面板，仅更新个人体验版。隔离测试未连接交易所，未部署正式账户服务。可用上一版静态包回退，无存储迁移。

## 个人工作台 0.10.0-alpha.36 · 盲盘揭晓进度

[实现与测试](https://github.com/Dotds/KLineAtlas/commit/61585dd8083a612640c1caa23d9a4a23aeb7212c) · [验收条件](preview/ROADMAP.md) · [两个部署包和校验清单](https://github.com/Dotds/KLineAtlas/commit/664400f4fdddeb5e97093f3e69224dc51e6b3575)

- 2026-12-29 修复盲盘揭晓在不足 10 根完整柱时请求未来时刻并中断的问题。现在显示实际推进根数，保留已见历史。阻止重复推进，切换或退出后丢弃旧响应。
- [六项回归](preview/local.test.mjs)在上一版静态包均失败，修复后通过。覆盖最新收盘、月线确认、历史回退、重入、切换和失败重试。检出范围内 191 项 Node、6 项 Python 测试通过，静态包解压复测 177 项通过。两个部署包均逐文件核对并通过 SHA-256 校验。
- 修改共用前端回放控件，仅更新个人体验版。隔离测试未连接交易所，未部署正式账户服务。回退可重新部署上一版静态包，无存储迁移。

## 个人工作台 0.10.0-alpha.35 · 成交报价与价格提醒

[实现与测试](https://github.com/Dotds/KLineAtlas/commit/e4919f6f6c874f839ecd57f4709548474a36a1e3) · [验收条件](preview/ROADMAP.md) · [两个部署包和校验清单](https://github.com/Dotds/KLineAtlas/commit/071dc3774c1db36ecd0a7c609ccad8179805138e)

- 2026-12-29 修复成交快照被迟到的推送或旧快照覆盖，以及切换周期重连后同一毫秒的不同报价导致上穿、下穿误报。每个合约在本页内存中保留最新成交，同毫秒保留首条有效值。继续按原成交时间检查 15 秒有效期。
- [四项回归](preview/local.test.mjs)在上一版静态包均失败，修复后通过。覆盖推送、快照、心跳、两种穿越、重连及单次暂停。检出范围内 185 项 Node、6 项 Python 测试通过，静态包解压复测 171 项通过。两个部署包均逐文件核对并通过 SHA-256 校验。
- 隔离测试未连接交易所，未改动正式账户环境或持久化数据。回退可重新部署上一版静态包。

## 个人工作台 0.10.0-alpha.34 · 共振订阅限流后恢复

[实现与测试](https://github.com/Dotds/KLineAtlas/commit/8c2651558de34cefb41e3dd43f32a987a56d5723) · [验收条件](preview/ROADMAP.md) · [两个部署包和校验清单](https://github.com/Dotds/KLineAtlas/commit/e83372022f35584c87dba8a0242bbd357c1a5e05)

- 2026-12-29 修复前台轮询遇到本机限流拦截时额外推迟订阅重试的问题。保留交易所指定的截止时间和上次有效基准。满足收盘确认条件后，在等待结束的首次前台轮询重新取数。实际取数失败仍至少等待一分钟。
- [三项回归](preview/local.test.mjs)在上一版静态包均失败，修复后通过。覆盖 75 秒限流、原跨度单次提醒、复盘与多合约共用限流时间、重新取数失败。检出范围内 181 项 Node、6 项 Python 测试通过，解包复测 167 项通过。两个部署包均逐文件核对并通过 SHA-256 校验。
- 使用隔离时钟和测试响应，未连接交易所或正式账户环境。回退可使用上一版静态包，无存储迁移。

## 个人工作台 0.10.0-alpha.33 · 共振复盘限流等待

[实现与测试](https://github.com/Dotds/KLineAtlas/commit/d1fcaf86050a3b5907de300dae7abaced4da336a) · [验收条件](preview/ROADMAP.md) · [两个部署包和校验清单](https://github.com/Dotds/KLineAtlas/commit/40858a7779f4eb137dfc3400387ddf72cd165d94)

- 2026-12-29 修复复盘固定等 60 秒后可能过早重试的问题。个人版按可读取的 `Retry-After` 和原有一分钟下限计算等待时间，并发返回取最晚截止时间。重查受限时提示剩余秒数。
- [四项回归](preview/local.test.mjs)在上一版静态包均失败，修复后通过。覆盖秒数、HTTP 日期、无效或过短的等待时间、并发返回、到期前后及重复请求合并。检出范围内 178 项 Node、6 项 Python 测试通过，静态包解压复测 164 项通过。两个包均已逐文件核对并通过 SHA-256 校验。
- 使用隔离时钟和测试响应，未向交易所发起限流测试。未改正式账户环境。回退可使用上一版静态包，无存储迁移。

## 个人工作台 0.10.0-alpha.32 · 盲盘笔记重开与历史核对

[实现与测试](https://github.com/Dotds/KLineAtlas/commit/fb02326fb837289fa1e1829ce6156e1fd6183ebe) · [验收条件](preview/ROADMAP.md) · [两个部署包和校验清单](https://github.com/Dotds/KLineAtlas/commit/cdc83a2ec88395b57b3a1c5323fa5b666d066fcb)

- 2026-12-28 修复在一根 K 线中途进入盲盘，锁定原稿后重开误报历史版本变化的问题。按最近确认收盘取数，重开时跳过旧缓存。兼容旧版 498 根窗口，须与原始截止时间和完整数据摘要一致。原笔记不改写。
- [五项回归](preview/local.test.mjs)在上一版静态包均失败，修复后通过。覆盖原稿重开、成交量修订、并发读取、旧笔记、收盘确认期和周月边界。检出范围内 174 项 Node、6 项 Python 测试通过，静态包解压复测 160 项通过。隔离测试未连接交易所或正式账户。
- [静态包](preview/KLineAtlas-Desk.zip) 28 项和[本机包](preview/KLineAtlas-CN.zip) 5 项通过逐文件比对及 [SHA-256 校验](preview/SHA256SUMS)。静态包仅 local.js 变化。无需迁移，可回退至 [alpha.31](https://github.com/Dotds/KLineAtlas/tree/7b6a5bf059db65a90e1b2545917c3af660aac8d8/preview)。

## 个人工作台 0.10.0-alpha.31 · 个人版 K 线缓存的收盘确认

[实现与测试](https://github.com/Dotds/KLineAtlas/commit/6c0bc2fc70e20a637f754ea84c919258c6c30e65) · [验收条件](preview/ROADMAP.md) · [两个部署包和校验清单](https://github.com/Dotds/KLineAtlas/commit/e2a6d16e1c0dafb3d29d498447ceb2b8ce530098)

- 2026-12-28 修复收盘前的临时量价因等待响应或缓存重读而被当作最终收盘值的问题。快照按首次请求时间判断末柱，临时缓存最迟在收盘后 1 秒过期。下次按需读取时重新取数，保留并发合并和限流退避。已确认的其他周期不重复读取。
- [四项新增回归](preview/local.test.mjs)在旧静态包均失败，修复后通过。分别验证主图、盲盘、跨收盘的并发读取和共振面板，另验已确认的 15 分钟窗口复用及 4 小时窗口原定重试。检出范围内 169 项 Node、6 项 Python 测试通过，静态包解压复测 155 项通过。隔离测试未连接交易所或正式账户。
- [静态包](preview/KLineAtlas-Desk.zip) 28 项、[本机包](preview/KLineAtlas-CN.zip) 5 项均通过逐文件比对及 [SHA-256 校验](preview/SHA256SUMS)。静态包仅 local.js 变化。无需迁移，可回退至 [alpha.30](https://github.com/Dotds/KLineAtlas/tree/6136a2236692291b940338dceba4701b0295a1f0/preview)。

## 个人工作台 0.10.0-alpha.30 · 主图 K 线推送顺序

[实现与测试](https://github.com/Dotds/KLineAtlas/commit/954175246f7e6bdecd3f0b5891deaf2b51c0d7bd) · [验收条件](preview/ROADMAP.md) · [两个部署包和校验清单](https://github.com/Dotds/KLineAtlas/commit/766a82bf278e132f1fe23009af9742566d854aa5)

- 2026-12-28 修复迟到的 K 线推送覆盖新量价和重复刷新连接心跳的问题。每条连接只保留当前与上一根柱的核对信息。新柱开始后仍接收上根的有效收盘，成交推送和收盘修订的争议检查保持独立。
- [五项回归](preview/local.test.mjs)在旧版静态包均失败，修复后通过，覆盖乱序、量倒退、同刻收盘、跨柱和周月边界。检出范围内 165 项 Node、6 项 Python 测试通过，静态包解压复测 151 项通过。隔离测试未连接交易所或正式账户。
- [静态包](preview/KLineAtlas-Desk.zip) 28 项和[本机包](preview/KLineAtlas-CN.zip) 5 项均通过逐文件比对及 [SHA-256 校验](preview/SHA256SUMS)。静态包仅 local.js 有变动。无需迁移，可回退至 [alpha.29](https://github.com/Dotds/KLineAtlas/tree/93ee6072ba8009af6a87dca36266d5a4b8a8e451/preview)。

## 个人工作台 0.10.0-alpha.29 · 非内置永续合约的主图推送

[实现与测试](https://github.com/Dotds/KLineAtlas/commit/d5a2025b9023b3f0a32813937c09d2214ea3d31a) · [验收条件](preview/ROADMAP.md) · [两个部署包和校验清单](https://github.com/Dotds/KLineAtlas/commit/ff47a9f7002a229e929a05aca9896e2f63711f46)

- 2026-12-28 修复搜索添加的合约能显示 K 线却漏收成交推送的问题。合约通过币安目录核验后，主图沿用原连接接收交易所成交和 K 线。拒绝错误频道、异常合约类型和时间偏差过大的事件。旧连接关闭后，迟到的回调不能再更新报价或重启心跳。
- [四项回归](preview/local.test.mjs)在上一版静态包均失败，修复后通过。检出范围内 160 项 Node、6 项 Python 测试通过，静态包解压复测 146 项通过。测试使用隔离环境，未连接交易所或正式账户。
- [静态包](preview/KLineAtlas-Desk.zip) 28 项和[本机包](preview/KLineAtlas-CN.zip) 5 项均通过逐文件比对和 [SHA-256 校验](preview/SHA256SUMS)。静态包仅 local.js 变化。无需迁移，可回退至 [alpha.28](https://github.com/Dotds/KLineAtlas/tree/30cc203995db1706eb59b95aedc458d9cb0cf06e/preview)。

## 个人工作台 0.10.0-alpha.28 · 共振订阅按合约共用本轮行情

[实现与测试](https://github.com/Dotds/KLineAtlas/commit/d974fad6068e574fe6e5838c929639a652fdf1f2) · [验收条件](preview/ROADMAP.md) · [两个部署包和校验清单](https://github.com/Dotds/KLineAtlas/commit/d43be4fe0348bbb3d118004ab6bbb60d47daada5)

- 2026-12-28 修复同轮首次读取失败后重复请求、恢复规则先读到旧缓存、跨过收盘时规则截止时间不一致的问题。先确定本轮到期的规则，再按合约读取三周期行情，保留各规则的独立基准和等待时间。
- [新增四项回归](preview/local.test.mjs)在上一版静态包均失败，修复后通过。检出范围内 156 项 Node、6 项 Python 测试通过，静态包解压复测 142 项通过。隔离测试未连接交易所或正式账户。
- [静态包](preview/KLineAtlas-Desk.zip) 28 项和[本机包](preview/KLineAtlas-CN.zip) 5 项均通过逐文件比对及 [SHA-256 校验](preview/SHA256SUMS)。静态包仅 local.js 有变化，无需迁移。可回退至 [alpha.27](https://github.com/Dotds/KLineAtlas/tree/c930c3ade74a31988d9f373b821852e964587fde/preview)。

## 个人工作台 0.10.0-alpha.27 · 复盘的历史截止时间

[实现与测试](https://github.com/Dotds/KLineAtlas/commit/36861429766887bd5b21f4054138a82818e1ff81) · [验收条件](preview/ROADMAP.md) · [两个部署包和校验清单](https://github.com/Dotds/KLineAtlas/commit/e4a215b2590421d912265847c098570d6e001423)

- 2026-12-28 修复个人版共振复盘和盲盘受到截止后异常柱影响的问题。先核对币安柱起止时间，再对截止时已经收盘的柱检查量价和连续性。非法截止时间不会触发当前行情请求。
- [三项回归](preview/local.test.mjs)在旧静态包均失败，修复后通过。检出范围内 152 项 Node、6 项 Python 测试通过，静态包解压后 138 项通过。隔离测试未连接交易所或正式账户。
- [静态包](preview/KLineAtlas-Desk.zip) 28 项和[本机包](preview/KLineAtlas-CN.zip) 5 项均通过逐文件比对和 [SHA-256 校验](preview/SHA256SUMS)。静态包仅 local.js 变化，无需迁移。可回退至 [alpha.26](https://github.com/Dotds/KLineAtlas/tree/ea7475a04f012c1748c0dbd363c738d9303d9bda/preview)。

## 个人工作台 0.10.0-alpha.26 · 实时更新期间的历史翻页

[实现与测试](https://github.com/Dotds/KLineAtlas/commit/314b6ea03dcb74e5f5a647b6ad0a185429e67d72) · [验收条件](preview/ROADMAP.md) · [静态包](preview/KLineAtlas-Desk.zip) · [本机包](preview/KLineAtlas-CN.zip) · [校验清单](preview/SHA256SUMS)

- 2026-12-27 修复「更早」把等待期间的实时新柱计入历史、在空响应或失败后跳页的问题。按原最早开盘时刻统计补入量，限制翻页右端。新手势或同一开盘时刻的联动收盘变化会取消原跳页，保留可用历史。
- [加载与计数](workbench.test.mjs)和[联动及手势](preview/layout.test.mjs)新增 6 项回归。检出范围内 149 项 Node、6 项 Python 测试通过，静态包解包复测 135 项通过。隔离测试未连接交易所或正式账户。
- 静态包更新 plot.js、tools.js、layout.js。静态包 28 项和本机包 5 项通过逐文件比对及 SHA-256 校验。无需迁移数据，可回退至 [alpha.25](https://github.com/Dotds/KLineAtlas/tree/22de53846f840598048a094e45bcdeab320d6d6c/preview)。

## 个人工作台 0.10.0-alpha.25 · 图表自动补柱的权限和质量核对

[实现与测试](https://github.com/Dotds/KLineAtlas/commit/65a951a28ed3a3a719f032910e4a6240fca49a7a) · [验收条件](preview/ROADMAP.md) · [静态包](preview/KLineAtlas-Desk.zip) · [本机包](preview/KLineAtlas-CN.zip) · [校验清单](preview/SHA256SUMS)

- 2026-12-27 修复自动补柱未复核权限版本、可能把待核行情标为正常的问题。两次取数均检查权限及响应中的品种和周期。拒绝未收盘或越界的补柱，保护请求期间新出现的争议状态。旧窗口的拒绝响应不清空新图。
- [7 项新增回归](workbench.test.mjs)覆盖权限变化、迟到响应、错误品种和周期、质量、时间边界与合法补齐。检出范围内 143 项 Node 和 6 项 Python 测试通过，静态包解包复测 129 项通过。使用隔离测试，未现场连接交易所或正式账户。
- 静态包仅更新 plot.js，未改动行情源和本机存储。静态包 28 项和本机包 5 项通过逐文件比对和 SHA-256 校验。可回退至 [alpha.24](https://github.com/Dotds/KLineAtlas/tree/dbf81d8fe1dfe1169d44c3778c28d483d2605faa/preview)。

## 个人工作台 0.10.0-alpha.24 · 共振量价校验

[实现与测试](https://github.com/Dotds/KLineAtlas/commit/76500bdb897f3671ec9e8860373498eb0237e421) · [验收条件](preview/ROADMAP.md) · [静态包](preview/KLineAtlas-Desk.zip) · [本机包](preview/KLineAtlas-CN.zip) · [校验清单](preview/SHA256SUMS)

- 2026-12-27 修复共振计算接收未通过直连接口的历史时，缺量仍可建立基准或被判作行情修订的问题。只检查实际使用的永续收盘窗口，等值十进制字符串按数值计算和记录版本。原消息不变，旧版字符串摘要可能与新摘要不同。
- [共振](confluence.test.mjs)和[订阅复盘](subscription.test.mjs)新增 5 项回归，修复前均失败。检出范围内 136 项 Node、6 项 Python 测试通过，静态包解包复测 122 项通过。隔离运行订阅程序验证缺量、零成交和真实数值变化，未连接正式账户或交易所验收。
- 静态包仅更新 confluence.js，未增加行情请求或修改存储。静态包 28 项和本机包 5 项均通过逐文件比对和 SHA-256 校验。可回退至 [alpha.23](https://github.com/Dotds/KLineAtlas/tree/a70c2c38e779741af510654ccb89a8de78e5a066/preview)。

## 个人工作台 0.10.0-alpha.23 · 档案与提醒重新核对信号

[实现与测试](https://github.com/Dotds/KLineAtlas/commit/293d8bf74e9f38ada3f0cf39ab6d58752ef1e027) · [验收条件](preview/ROADMAP.md) · [静态包](preview/KLineAtlas-Desk.zip) · [本机包](preview/KLineAtlas-CN.zip) · [校验清单](preview/SHA256SUMS)

- 2026-12-27 修复「回看确认」可能复用旧历史，导致成交量修订后仍显示原信号的问题。币安永续重新取数，复用同一在途请求。按请求时间截断观察数据，检查返回的品种、周期和行情质量，并在展示前复核当前权限。保留原始档案、提醒及主图。
- [六项回归](preview/local.test.mjs)覆盖修订与恢复、并发请求、错标的或错周期、时间边界、质量缺失和中途撤权。检出范围内 131 项 Node 与 6 项 Python 测试通过，静态包解包复测 108 项通过。测试使用隔离夹具，未现场连接交易所或正式账户。
- 静态包仅变更 review-ui.js。静态包 28 项和本机包 5 项均通过逐文件比对与 SHA-256 校验。可回退至 [alpha.22](https://github.com/Dotds/KLineAtlas/tree/c7a6432ffe7596c8e43407b8a9e0083c506f79f7/preview)，无需迁移数据。

## 个人工作台 0.10.0-alpha.22 · 联动图历史读数

[实现与测试](https://github.com/Dotds/KLineAtlas/commit/00356bf0c43554acf7d385c5d5448f327c4a7d69) · [验收条件](preview/ROADMAP.md) · [静态包](preview/KLineAtlas-Desk.zip) · [本机包](preview/KLineAtlas-CN.zip) · [校验清单](preview/SHA256SUMS)

- 2026-12-27 修复联动光标提前展示较长周期最终收盘价的问题。被联动的柱在选中时刻尚未收盘时，清除十字线报价、面板价格及主图逐柱读数和解读。保留原图走势、子图选点和多周期共振的截止时间。
- [逐柱查看回归](preview/layout.test.mjs)修复前复现 4 项失败，新增共 5 项，含 360、390 和 1366 像素布局、主子图调换、同刻收盘、修订和未收盘更新。隔离环境 125 项 Node 和 6 项 Python 测试通过，静态包解包复测 102 项通过。未现场连接交易所或正式账户。
- 静态包仅变更 layout.js、plot.js 和 tools.js，未增加请求或存储。静态包 28 项和本机包 5 项通过逐文件比对与 SHA-256 校验。可回退至 [alpha.21](https://github.com/Dotds/KLineAtlas/tree/0a888b513c96fa3628a1f1e01c3f0148f83feb8a/preview)。

## 个人工作台 0.10.0-alpha.21 · 主图共振缺柱后自动重查

[实现与测试](https://github.com/Dotds/KLineAtlas/commit/38ab0b328ee7f8ebf5b17847e816e6753ffbe9e5) · [验收条件](preview/ROADMAP.md) · [静态包](preview/KLineAtlas-Desk.zip) · [本机包](preview/KLineAtlas-CN.zip) · [校验清单](preview/SHA256SUMS)

- 2026-12-27 修复自动核对反复读取 90 秒历史缓存中的残缺数据。每个周期按收盘时间记录重试边界，满 60 秒后随前台刷新跳过该窗口缓存。手动重查、在途合并、限流退避和历史截止规则保持不变。
- [隔离回归](preview/local.test.mjs)覆盖实时与历史、连续失败、手动重查后恢复和跨 15 分钟收盘。修复前复现 4 项失败。检出范围内 120 项 Node 和 6 项 Python 测试通过，静态包解包复测 91 项通过。未连接交易所或正式账户验收。
- 静态包仅更新 confluence-ui.js。静态包 28 项、本机包 5 项通过逐文件对比和 SHA-256 校验。可回退至 [alpha.20](https://github.com/Dotds/KLineAtlas/tree/4c35b01dafc669d05ad76c1091e9c0a5c48a5533/preview)，无需迁移数据。

## 个人工作台 0.10.0-alpha.20 · 联动信号复盘的收盘边界

[实现与测试](https://github.com/Dotds/KLineAtlas/commit/f66419bcffc9c27f4511d59e133fabe675e6159c) · [验收条件](preview/ROADMAP.md) · [静态包](preview/KLineAtlas-Desk.zip) · [本机包](preview/KLineAtlas-CN.zip) · [校验清单](preview/SHA256SUMS)

- 2026-12-26 修复点击短周期子图后，信号复盘提前使用较长周期最终收盘价的问题。主图柱须在所选子图收盘时刻和当前时刻之前或恰好同时收盘，并遵守主图翻页右端。回到最新后解除光标限制。保留档案和提醒独立回看入口。
- [4 项新增测试](review.test.mjs)覆盖观察期内的未来失效、修订后版本一致、边界相等、未收盘柱、翻页、无可用历史和盲盘。修复前均失败，修复后本次检出的 117 项 Node、6 项 Python 测试通过，静态包解包复测 81 项通过。使用隔离测试，未现场验收交易所或正式账号。
- 仅更新工作台两个共用前端脚本，未变更行情源、账户环境和交易逻辑。静态包 28 个文件、本机包 5 个文件，均通过 `python3 preview/pack.py --check` 和 preview 目录下的 `sha256sum -c SHA256SUMS`。可回退到 [alpha.19](https://github.com/Dotds/KLineAtlas/tree/264514db0942badd1ef66ec086669569ead597e4/preview)。

## 独立网页版 · 2026-12-26 修复下载包行情校验不同步

[修复与测试](https://github.com/Dotds/KLineAtlas/commit/adb62ac4b4e70f14028dcc62e59aa9b32befb13f) · [独立页面](KLineAtlas.html) · [静态部署包](KLineAtlas-web.zip) · [校验清单](SHA256SUMS) · [构建验收](https://github.com/Dotds/KLineAtlas/actions/runs/51925818492)

- [上一版构建](https://github.com/Dotds/KLineAtlas/actions/runs/51916893016)在复现静态包时失败。根目录两份下载中仍使用旧的 feeds.js 和 perps.js。同步现有源码对缺失成交量、异常价格类型的检查。仅更新独立网页版分发文件，个人工作台仍为 alpha.19，不涉及私有站、账户服务或下单。
- 运行 `python3 build.py --check` 可一次列出缺失或过期的文件及 ZIP 中内容不同的成员。检查只读。需要重新生成时运行 `python3 build.py`，同时提交根目录 HTML、ZIP 和 SHA256SUMS。使用 `sha256sum -c SHA256SUMS` 核对两份下载。
- [新增 3 项回归测试](test_standalone.py)，核对两个行情模块在 HTML 与 ZIP 中的字节，覆盖同时过期、清单缺失、额外条目以及损坏的归档。GitHub 验收通过 107 项根目录 Node、20 项 Python、26 项个人版 local 测试。ZIP 含 14 个文件共 143,601 字节，单文件 HTML 为 142,038 字节，均通过原生构建复现与 SHA-256 检查。

## 个人工作台 0.10.0-alpha.19 · 逐柱查看与历史翻页

[实现与测试](https://github.com/Dotds/KLineAtlas/commit/77ad82192dd2950a5328d8faf068780e311783c4) · [验收条件](preview/ROADMAP.md) · [静态包](preview/KLineAtlas-Desk.zip) · [本机包](preview/KLineAtlas-CN.zip) · [校验清单](preview/SHA256SUMS)

- 2026-12-26 增加选中柱价格、涨跌幅、收盘状态、前后移动及「回最新」。修复历史翻页残留旧光标、推送重绘打断拖动和补历史后跳回旧窗口。未改行情源、账户环境及交易逻辑。
- 浏览器预览使用币安 BTCUSDT 永续行情，核对 360、390 像素宽的选中柱及返回，验证横滑翻页、跨屏步进、桌面双图方向键和 Esc。未在实体手机或正式账户环境验收。
- 113 项 Node、6 项 Python 测试通过，静态包解包复测 71 项通过。两个包分别含 28 和 5 个文件，通过 `python3 preview/pack.py --check` 和 preview 目录下的 `sha256sum -c SHA256SUMS`。回退可使用 [alpha.18](https://github.com/Dotds/KLineAtlas/tree/0d1b91f5ec7b1893138104a55e3f429b47b87272/preview)。

## 个人工作台 0.10.0-alpha.18 · 手机与桌面看盘改版

[实现与测试](https://github.com/Dotds/KLineAtlas/commit/40a4e3f6e567b51edabdbefca907ccfabefd48f3) · [验收条件](preview/ROADMAP.md) · [静态包](preview/KLineAtlas-Desk.zip) · [本机包](preview/KLineAtlas-CN.zip) · [校验清单](preview/SHA256SUMS)

- 2026-12-26 手机采用底部导航、可展开的 24 小时行情详情、两行量价信息和自适应工具菜单。为时间轴预留高度。桌面可分别收起自选、解读，按 / 搜索。原有行情、权限和本地存储逻辑不变，未改正式服务。
- 浏览器预览中收到 BTCUSDT 永续推送，检查 360、390 像素宽布局，验证详情收起、月 K、还原、桌面搜索和侧栏伸缩。为浏览器视口检查，未覆盖实体手机或正式登录。
- 108 项 Node、6 项 Python 测试通过，静态包解包复测 66 项通过。两个包分别含 28 和 5 个文件，已通过 `python3 preview/pack.py --check` 和 preview 目录下的 `sha256sum -c SHA256SUMS`。回退可使用 [alpha.17](https://github.com/Dotds/KLineAtlas/tree/bb28c0afc79c7e6d6f0e2e35a5513163272c1311/preview)。

## 个人工作台 0.10.0-alpha.17 · 自选榜单隔离推送和快照

[实现与测试](https://github.com/Dotds/KLineAtlas/commit/9f71158a9282c50dc2fc497303a857ae6db51705) · [验收条件](preview/ROADMAP.md) · [静态包](preview/KLineAtlas-Desk.zip) · [本机包](preview/KLineAtlas-CN.zip) · [校验清单](preview/SHA256SUMS)

- 2026-12-26 修复组内未订阅合约的推送可以改变涨跌统计并延后重连的问题。分开校验币安永续 24 小时推送和快照，拒绝异常合约类型。同刻快照不相互覆盖，避免榜单与顶部数据不一致。未改主图成交、提醒、账户服务或交易逻辑。
- [5 项新增测试](preview/local.test.mjs)在旧版均失败。修复后根目录和个人版 105 项 Node、6 项 Python 测试通过，静态包解包复测 63 项通过。使用隔离事件验证，未现场验证交易所连接与正式登录。
- 两包通过 `python3 preview/pack.py --check` 和 preview 目录下的 `sha256sum -c SHA256SUMS`。静态包 26 个文件中仅 market.js 变化。回退可使用 [alpha.16](https://github.com/Dotds/KLineAtlas/tree/8b7e8787721a017e3cda5d8f56b7b4abca7511e1/preview)。

## 个人工作台 0.10.0-alpha.16 · 大分组自选搜索优先推送

[实现与回归测试](https://github.com/Dotds/KLineAtlas/commit/4675baf51a3327cabd2eec1c24b2aac48e55c8c3) · [验收条件](preview/ROADMAP.md) · [静态包](preview/KLineAtlas-Desk.zip) · [本机包](preview/KLineAtlas-CN.zip) · [校验清单](preview/SHA256SUMS)

- 2026-12-26 修复大分组中搜索命中的合约只能等待快照的问题。币安永续 24 小时统计在 48 个订阅名额内先保留当前合约，再按自选原序纳入命中项。连续输入合并切换，切组移除已订阅合约时立即关闭旧连接。
- [新增 4 项测试](preview/local.test.mjs)，覆盖百项自选、连续筛选、后台暂停与恢复、小组不重连和旧组迟到消息。修复前复现 2 项失败。修复后根目录和个人版 100 项 Node、6 项 Python 测试通过，静态包解包复测 58 项通过。测试使用隔离事件，未现场核验交易所推送或正式登录。未改账户环境、行情源和交易逻辑。
- `python3 preview/pack.py --check` 核对静态包 26 个文件及本机包 5 个文件，在 preview 目录执行 `sha256sum -c SHA256SUMS` 均通过。静态包仅 market.js 变化。回退可使用 [alpha.15](https://github.com/Dotds/KLineAtlas/tree/c941a7d2feea8ae1971ebccbc2bd61e42cf287ee/preview) 对应包。

## 个人工作台 0.10.0-alpha.15 · 共振消息复盘优先处理撤权

[实现与回归测试](https://github.com/Dotds/KLineAtlas/commit/c7b5ae7ed0aadfe9b9d0c22fbd735f6ae2b083b9) · [验收条件](preview/ROADMAP.md) · [静态包](preview/KLineAtlas-Desk.zip) · [本机包](preview/KLineAtlas-CN.zip) · [校验清单](preview/SHA256SUMS)

- 2026-12-24 在隔离测试中复现先到的 503 或缺柱掩盖另一端历史请求的权限拒绝。现在两个截止时间共用相同历史窗口，普通错误等待其余窗口完成，401、403 或权限版本变化直接触发当前复盘的权限处理。旧复盘的迟到响应不能关闭新面板。
- [新增 6 项测试](subscription.test.mjs)，覆盖混合错误、慢请求、重试和面板切换。修复前 3 项失败，修复后本次检出的根目录及个人版共 96 项 Node、6 项 Python 测试通过，解包复测 54 项通过。使用隔离接口，未现场验收正式登录或实时行情。未改正式账户环境、存储或行情源。
- 运行 `python3 preview/pack.py --check` 核对 26 个静态文件及 5 个本机包文件，在 preview 目录执行 `sha256sum -c SHA256SUMS`。静态包仅 subscription.js 变化。回退可使用 [alpha.14](https://github.com/Dotds/KLineAtlas/tree/454824d4cc9377ba8f53af84cb20fd064a332982/preview) 对应包。

## 个人工作台 0.10.0-alpha.14 · 共振雷达待核重扫与撤权处理

[实现与回归测试](https://github.com/Dotds/KLineAtlas/commit/aaf7d56b3c9e02cb322a8dadb7c8b85a7a191aa5) · [验收条件](preview/ROADMAP.md) · [静态包](preview/KLineAtlas-Desk.zip) · [本机包](preview/KLineAtlas-CN.zip) · [校验清单](preview/SHA256SUMS)

- 2026-12-24 在隔离测试中复现待核合约重扫仍读取缺柱缓存。修复后两个合约首次共读取 6 个窗口，只有一个合约待核时重扫新增 3 次请求。补齐后恢复缓存，不会因重扫重复提示。
- 修复较早周期的普通网络错误掩盖其他周期权限拒绝的问题。当前扫描收到 401 或 403 后停止并清除面板。旧轮次的迟到拒绝不影响新扫描。未改正式环境、行情源和存储。
- [新增 4 项测试](preview/radar-retry.test.mjs)，含 59,999 和 60,000 毫秒限流边界。所检出的根目录和个人版共 90 项 Node、6 项 Python 测试通过，解包复测 37 项通过。使用隔离面板接口和测试数据，未现场验收真实行情或正式登录。
- 运行 `python3 preview/pack.py --check` 核对 26 个静态文件及 5 个本机包文件，在 preview 目录执行 `sha256sum -c SHA256SUMS`。静态包仅 radar-ui.js 变化。回退可使用 [alpha.13](https://github.com/Dotds/KLineAtlas/tree/0ca5b0891ab2ec500e442e96ac2b16e3095c69f0/preview) 对应包。

## 个人工作台 0.10.0-alpha.13 · 修复主图共振重新核对读取旧数据

[实现与回归测试](https://github.com/Dotds/KLineAtlas/commit/d566ab18dc6d05a33ef33d7d2e2bd28ecced2521) · [验收条件](preview/ROADMAP.md) · [静态包](preview/KLineAtlas-Desk.zip) · [本机包](preview/KLineAtlas-CN.zip) · [校验清单](preview/SHA256SUMS)

- 2026-12-24 在隔离测试中复现主图共振手动核对仍使用旧图和 90 秒历史缓存。修复后个人版手动核对按各周期收盘重新读取，历史光标保持截止时间，实时视图跨过收盘后重绘不丢失结果。保留自动跟随时的图表复用和交易所退避。
- 缺柱时暂停共振，失败窗口不能在下一次自动核对时用旧图恢复。回归覆盖补柱、价格修订、跨收盘、原图不变以及切换标的后的迟到响应。新增两组测试在修复前均失败，修复后通过。
- 本次检出的根目录及个人版 86 项 Node、6 项 Python 测试通过。解包复测 33 项通过。测试使用隔离数据与面板接口，未进行真实行情或正式账户现场验收。未改变行情源、账户权限和存储。
- 运行 `python3 preview/pack.py --check` 核对 26 个静态文件、5 个本机包文件，在 preview 目录执行 `sha256sum -c SHA256SUMS`。静态包仅 confluence-ui.js 变化。回退可使用 [alpha.12](https://github.com/Dotds/KLineAtlas/tree/c9256507fa61d5867f28b4aaf1179e105502b9b8/preview) 对应包。

## 个人工作台 0.10.0-alpha.12 · 修复乱序成交引起的价格提醒误报

[实现与回归测试](https://github.com/Dotds/KLineAtlas/commit/284442f79cef462bd346f04dc4d1513c9e8c3fd6) · [验收条件](preview/ROADMAP.md) · [静态包](preview/KLineAtlas-Desk.zip) · [本机包](preview/KLineAtlas-CN.zip) · [校验清单](preview/SHA256SUMS)

- 2026-12-24 在隔离测试中复现迟到的低价覆盖基准，导致价格持续高于目标时误报上穿。现在每条价格规则只用时间严格更新的合约成交推进基准。重复时间不会阻断后续真实穿越。
- 修复旧快照返回时沿用过期推送状态的问题。按较新成交的源时间重新检查 15 秒有效期。拒绝异常价格和时间字段。未变更行情源、账户环境、权限或本地存储。
- 修复前新增的 3 项测试均失败。修复后本次检出的根目录及个人版 84 项 Node、6 项 Python 测试通过。静态包解压复测 31 项通过。未使用真实账号或实时行情作现场验收。
- 运行 `python3 preview/pack.py --check` 逐项核对 26 个静态文件、5 个本机包文件，在 preview 目录执行 `sha256sum -c SHA256SUMS`。静态包仅 perps.js、local.js 变化。回退可使用 [alpha.11](https://github.com/Dotds/KLineAtlas/tree/16d8d91827002adb237fd15b8c2053a3eb512927/preview) 对应包。

## 个人工作台 0.10.0-alpha.11 · 修复币安缺失成交量被当作零成交

[实现与回归测试](https://github.com/Dotds/KLineAtlas/commit/b26e5d8b14824b6c63620f9cda82dfa8742f4d0b) · [验收条件](preview/ROADMAP.md) · [静态包](preview/KLineAtlas-Desk.zip) · [本机包](preview/KLineAtlas-CN.zip) · [校验清单](preview/SHA256SUMS)

- 2026-12-23 复现币安 K 线中空值、空串、布尔值和数组经数值转换后被当作有效行情。历史与推送现在共用价格和成交量校验，保留真实零成交。个人版不再接收事件时间或收盘标识异常的 K 线。
- 隔离测试中，补柱后缺量时两条订阅仍待核，无新消息。恢复后从原基准核对，单次规则仅命中一次。复盘拒绝缺量，立即重查可接受有效零成交。无效推送被丢弃，下一根有效收盘可正常接收。
- 本次检出的根目录与个人版 70 项 Node、6 项 Python 测试通过。解包复测 17 项通过。运行 `python3 preview/pack.py --check` 逐项核对 26 个静态文件、5 个本机包文件，再到 preview 目录执行 `sha256sum -c SHA256SUMS`。静态包仅 feeds.js、local.js 变化，未更改界面、账户环境或存储。未现场验收实时行情和正式登录。回退使用 [alpha.10](https://github.com/Dotds/KLineAtlas/tree/616ab6b5590196fd61ec81c98987eff6cfaa84e2/preview) 对应包。

## 个人工作台 0.10.0-alpha.10 · 修复共振复盘的周期收盘价

[实现与测试](https://github.com/Dotds/KLineAtlas/commit/13c018e69ba5f808faef5c631809c4ef9998697b) · [使用说明](preview/README.md#共振消息复盘) · [静态包](preview/KLineAtlas-Desk.zip) · [本机包](preview/KLineAtlas-CN.zip) · [校验清单](preview/SHA256SUMS)

- 2026-12-23 在隔离浏览器中复现同一根 4 小时柱旁出现两次不同的 15 分钟收盘价。修复后图上方随周期显示对应收盘价与时间，保留独立的 15 分钟消息对照。只改共用复盘显示，不改变行情来源、权限、订阅或消息格式。
- 本次检出的根目录与个人版通过 68 项 Node、6 项 Python 测试。新增整点跨窗测试。360 像素隔离页面验证三个周期切换零新增请求、双图无横向溢出、缺柱后重新核对、修订提示及原消息不变。账户浏览器回归已补充断言，仅做语法检查，未运行正式账户或实时行情验收。
- 运行 `python3 preview/pack.py --check` 验证 26 个静态文件及 5 个本机包文件，在 preview 目录运行 `sha256sum -c SHA256SUMS`。回退可使用 [alpha.9](https://github.com/Dotds/KLineAtlas/tree/ddfadf4dd6970918a3690111716cb560a8128637/preview) 的相应包，保留原站访问范围。

## 个人工作台 0.10.0-alpha.9 · 长桥沪深只读行情

[实现与测试](https://github.com/Dotds/KLineAtlas/commit/674e841d09d5346af96073558af2b1c5eef665fc) · [本机说明](preview/ASHARE.md) · [本机包](preview/KLineAtlas-CN.zip) · [静态包](preview/KLineAtlas-Desk.zip) · [校验清单](preview/SHA256SUMS)

- 2026-12-23 新增个人版「A 股」入口。静态页生成地址，本机服务用长桥报价与 K 线订阅读取指数、个股，按来源时间标记快照、推送和滞后。未配置时留空。沿用原有币安永续、分时与结构分析，未改正式服务或数据库。
- 本次检出的根目录与个人版测试有 67 项 Node、17 项 Python 通过。含 [前台检查](preview/ashare.test.mjs)及[网关合约](test_ashare.py)。静态浏览器核对指数入口及 603728.SH 地址生成。从本机包解压启动隔离回环测试，验证资源、拒绝跨源和无凭据空报价。行情夹具仅在测试中使用。
- 运行 `python3 preview/pack.py --check` 验证 26 个静态文件与 5 个本机包文件，再到 preview 目录执行 `sha256sum -c SHA256SUMS`。本机包包含静态压缩包。长桥 SDK 需在本机另装，未分发密钥、私有站点配置或行情记录。
- 尚未使用授权账户验收真实推送、延迟与交易日历，未运行正式环境验收。回退可停止本机进程，从 [alpha.8](https://github.com/Dotds/KLineAtlas/tree/acdf3931f61c3304f8d84235ba18390a9f993c03/preview) 重建静态版，保持原访问范围。

## 个人工作台 0.10.0-alpha.8 · 共振订阅补柱重试

[验收条件](preview/ROADMAP.md) · [代码与回归测试](https://github.com/Dotds/KLineAtlas/commit/05af31be0d8703012e8255fa445c44e101dec01d) · [说明](preview/README.md#共振订阅与站内消息) · [部署包](preview/KLineAtlas-Desk.zip) · [校验清单](preview/SHA256SUMS)

- 2026-12-23 复现个人版订阅在第 60 秒仍读取 90 秒缓存中的缺柱历史，补齐后未能投递。现在到期重查三个周期，同轮同合约、同收盘的待核规则共享结果。保留交易所退避、原有基准、各规则冷却与单次投递逻辑。
- 在隔离测试中，59,999 毫秒没有新增请求，60,000 毫秒两条规则合计新增 3 个请求，补齐后命中一次。两个合约连续缺柱时每轮分别只读 3 个窗口，其中一个恢复不会清除另一个的待核状态。
- 本次检出的根目录及个人版 Node 测试共 62 项通过，另通过 1 项 Python 分发测试。从部署包解压的个人版脚本通过 10 项复测。运行 `python3 preview/pack.py --check` 核对 25 个文件，并在 preview 目录执行 `sha256sum -c SHA256SUMS`。与上一版相比只有 local.js 变化。
- 未进行交易所现场补柱或正式账户验收。无存储迁移。回退时可从 [64d0826](https://github.com/Dotds/KLineAtlas/tree/64d082677e5badd7c0ba62e92d638caa30b74f3f/preview) 取回上一版部署包并保留原站点及访问设置。

## 工作台 0.10.0-alpha.7 · 共振消息复盘与历史刷新

[验收条件](preview/ROADMAP.md) · [使用说明](preview/README.md#共振消息复盘) · [部署包](preview/KLineAtlas-Desk.zip) · [校验值](preview/SHA256SUMS)

- 沿用 [2f055cd 的双图复盘](https://github.com/Dotds/KLineAtlas/commit/2f055cd26d0be24d577a78135b2e71ea62bf2453)。[本次修复](https://github.com/Dotds/KLineAtlas/commit/79a769b8775f97aef23ad30d1ec358b058ac0a54)解决个人版重复使用 90 秒内旧历史导致补柱和修订不可见的问题。复盘成功或失败均可重新核对，保留所选周期。沿用原有收盘截断、权限检查和限流退避。
- 2026-12-23 先复现补齐后仍提示缺柱，再通过 61 项 Node 测试（本次检出的根目录测试及个人版）和 1 项 Python 分发校验。参见[缓存与并发](preview/local.test.mjs)及[版本对照](subscription.test.mjs)。用 `python3 preview/pack.py --check` 核对 25 个文件，再在 preview 目录执行 `sha256sum -c SHA256SUMS`。
- 360 像素浏览器隔离测试通过。测试中基准、首次复盘、缺柱和恢复四轮各读取 4 个不同窗口，恢复后显示双图及修订，4 小时仍选中，原消息不变，无横向溢出。另用独立构建检查 BTCUSDT 成交与 24 小时推送。测试夹具不在发布包中。
- [账户端窄屏测试](service/tests/test_desk.py)增补刷新断言，本轮仅检查 Python 语法，未运行 PostgreSQL 集成套件或正式环境验收。无数据库迁移。个人版回退可从上方 2f055cd 重建，保留同源存储与原访问范围，回退后可能再次命中旧缓存。

## 工作台 0.10.0-alpha.6 · 共振订阅与站内消息

[需求](preview/ROADMAP.md) · [使用与口径](preview/README.md#共振订阅与站内消息) · [部署包](preview/KLineAtlas-Desk.zip) · [校验值](preview/SHA256SUMS)

- [统一算法](service/atlas_service/static/subscription.js)在浏览器和账户提醒进程中复用。[后台](service/atlas_service/alerts.py)通过 [Node 入口](service/atlas_service/subscription.cjs)校验历史和提取证据。[个人版](preview/local.js)用前台轮询和本机收件箱。无新运行时依赖和数据库迁移。
- 账户接口沿用 `POST /api/v1/me/alerts`，模式为 `confluence`，周期固定 `15m`。区域 `side` 取 `all/l/h`，变化 `change` 取 `all/add/gain/loss/drop/replace`。不接受目标价。其余字段见[集成用例](service/tests/test_subscription.py)。授权规则返回 `check.end` 和 `check.pending`，消息包含起止收盘、两端价格、变化总数和各段来源。确认时间采用收盘，触点采用柱起始，时间单位均为毫秒。
- 2026-12-23 本地通过 125 项账户测试、102 项 Node 测试和 12 项 Python 单元测试。刷新功能调整后另跑工作台 8 项浏览器测试。覆盖[算法](subscription.test.mjs)、[账户隔离和缺口](service/tests/test_subscription.py)、[手机交互](service/tests/test_desk.py)和[个人版](preview/local.test.mjs)。独立构建、分发包及产品规划归档校验通过。
- 浏览器实测 BTCUSDT 成交推送、14 个合约扫描、草稿与刷新。个人版 24 个静态文件与 ZIP 逐一核对。真实行情验收只覆盖当次访问，触发测试使用隔离夹具。未连接正式身份服务或开通正式后台。
- 回退前先暂停共振订阅。账户进程和 Web 必须一起切换，回退前备份数据库，保留同源个人站资料。旧版不识别新规则及证据，需要读取这些记录时恢复本版。上一版为 [2b2b1df](https://github.com/Dotds/KLineAtlas/tree/2b2b1df44fa875d7500c0e7e75d87403755aeb48)。

## 工作台 0.10.0-alpha.5 · 自选共振雷达

[产品范围](preview/ROADMAP.md) · [使用与边界](preview/README.md#自选共振雷达) · [独立部署包](preview/KLineAtlas-Desk.zip) · [校验清单](preview/SHA256SUMS)

- [radar.js](service/atlas_service/static/radar.js) 共用上一版的已收盘区域算法，对照两次快照的同向合法报价及触点。[radar-ui.js](service/atlas_service/static/radar-ui.js) 处理分组、权限、限并发、筛选、前台变化记录和价格提醒草稿。沿用既有行情接口与账户授权，不新增数据库、定时服务或存储键。
- [算法回归](radar.test.mjs) 9 项涵盖区间拆分、重复收盘、缺口恢复、股票非交易时段、提醒精度和三周期排序。[工作台浏览器测试](service/tests/test_desk.py) 覆盖 360 像素屏幕、撤权、迟到响应、无分析权限时不取数、提醒草稿和结果跳转。本轮本地通过 121 项账户测试、96 项 Node 测试与 12 项个人版 Python 测试。
- 个人工作台浏览器实测扫描初始 14 个合约，检查了近价及三周期筛选，并核对 BTCUSDT 和 MONUSDT 的预填方向与精度，未保存规则。数据只反映验收时的连通性。分发包共 22 个文件，逐文件与站点输出比对。回滚可从 [Alpha.4](https://github.com/Dotds/KLineAtlas/tree/a3234972b3295780673502d42e88be8b55468562) 重建，保留同源与访问范围。
- 发布个人工作台不代表正式账户环境已上线。正式部署仍需核验身份服务和行情许可，服务端共振订阅另列后续版本。

## 工作台 0.10.0-alpha.4 · 多周期共振

[需求与验收](preview/ROADMAP.md) · [使用说明](preview/README.md#多周期共振) · [部署包](preview/KLineAtlas-Desk.zip) · [校验值](preview/SHA256SUMS)

- [计算](service/atlas_service/static/confluence.js)按收盘时刻截断三个周期，按合法报价拆分同向交集。重合区的确认时间取成员确认时间的最大值。双周期与三周期分别计数。[界面](service/atlas_service/static/confluence-ui.js)共用同一份计算结果，提供可隐藏的主图标注、最近价位、全部交集及按区域追溯双触点。
- [算法测试](confluence.test.mjs)覆盖最小价位、反向区域、分段投票、历史截止与缺柱。[浏览器验收](service/tests/test_desk.py)覆盖窄屏、数据中断与恢复、历史截止、盲盘、延迟响应和撤权。119 项账户测试、87 项 Node 测试和 12 项个人版 Python 测试在本地通过。真实行情预览检查了 BTC 与 ETH 永续及切换品种。没有将行情快照或账户信息写入部署包。
- 个人体验版用 [构建器](preview/build.py)和[打包器](preview/pack.py)生成 20 个文件，已和待发布目录逐字节核对。账户版更新服务的静态资源路由与工作台文件，不改数据库、账户授权或行情源。保留原有浏览器存储键。回滚可从 [Alpha.3](https://github.com/Dotds/KLineAtlas/tree/bf798a5286b4d6555ebe3f6010c9c80ee74b9fdf) 重建。正式账户部署仍需实地核对登录、权限及行情许可。

## 工作台 0.10.0-alpha.3 · 信号复盘

[需求和验收](preview/ROADMAP.md) · [复盘口径](preview/README.md) · [静态站点](preview/KLineAtlas-Desk.zip) · [校验值](preview/SHA256SUMS) · [计算与快照测试](review.test.mjs)

- 工作台使用 [review.js](service/atlas_service/static/review.js) 按确认区域评估已收盘数据，[review-ui.js](service/atlas_service/static/review-ui.js) 提供统计、过滤、逐根回看和档案复核。两端共用逻辑。主图 K 线与复盘横轴使用设备本地时间，原独立单页保持原有时间口径。
- [账户提醒进程](service/atlas_service/alerts.py)与[个人适配器](preview/local.js)为新触发的突破、跌破消息附上区域证据。无需数据库迁移。原消息缺少证据时只读，归档修订不会静默替换旧记录。
- 个人站静态包共 18 个文件，已对照待部署目录逐文件复核。账户部署须同时更新工作台、服务进程与提醒进程。回滚使用 [Alpha.2 提交](https://github.com/Dotds/KLineAtlas/tree/8a97bc70957d1797e5cc552d0affc57b7176357c)。
- 账户自动化见 [浏览器用例](service/tests/test_desk.py) 和 [收件箱隔离用例](service/tests/test_research.py)。真实行情浏览器预览使用 BTCUSDT 15 分钟，复核了完整样本数、筛选分母、回看起点和首次失效位置。未将用户资料或行情快照加入 Git。

## 工作台 0.10.0-alpha.2 · 个人体验

[需求与验收](preview/ROADMAP.md) · [使用与验证](preview/README.md) · [静态包](preview/KLineAtlas-Desk.zip) · [校验清单](preview/SHA256SUMS) · [打包脚本](preview/pack.py)

自选查找、切换、最近关键位和提醒预填在两端共用。币安 24 小时榜单仅在个人体验站开启。账户后端版本和数据库不变。交付包含 16 个静态文件，不打包真实用户资料、测试行情、访问令牌或服务器配置。自动化校验入口为 `python3 -m unittest`，修改共享源码后用 `python3 preview/pack.py` 同步分发包。

## 账户版候选交付

[开发记录与改动](https://github.com/Dotds/KLineAtlas/pull/3) · [源码压缩包](https://github.com/Dotds/KLineAtlas/archive/refs/heads/feat/account-workspace.zip) · [安装手册](service/DEPLOY.md) · [状态、测试与限制](product/PROGRESS.md)

基于 v0.9 分支的 4d1e6f4 继续迭代，保留此前工作。账户代码、八个迁移、工作台资源、部署文件和隔离测试在 service/。个人版 HTML、ZIP、校验文件和共享引擎在仓库根目录。product/ 保存规划、原始 PDF、可重建的任务索引与进度。仅下载静态 ZIP 无法运行账户系统。当前没有生产部署、正式标签或真实行情可用率承诺。

项目以公开仓库的提交为版本记录。每次完成一个可验证的增量，一起提交对应的实现、使用说明、测试与已知限制。回退时使用对应提交的完整目录。密钥、私人数据、未经许可的行情和依赖缓存不入库。

## 01 · 需求与设计归档

- [产品需求](PRD.md) 和 [15 页排版稿](KLineAtlas-PRD-v0.1.pdf)
- [保留的原始页面](prototype-v0.1.html) 和 [带指引的评审稿](KLineAtlas-Review.html)
- [主图](desk.png)、[突破前](before.png)、[突破失效](failure.png)、[筛选页](signals.png)
- [设计源码](design-source-v0.1.zip) 含可编辑 SVG、绘图与 PDF 构建工具、冻结输入、非价格短测时间记录和复现说明
- [行情短测](TESTING.md)、[HTTP 探测](probe.py)、[推送探测](stream.py)、[原型测试](check.mjs)

验收已覆盖 9 个标的 × 10 个周期 × 3 种固定剧本、回放边界和零量处理。此阶段是产品评审基线。文档里的指标是验收目标，不能视为服务承诺。

## 02 · 公开行情和本地文件

[数据契约](DATA.md) · [浏览器数据层](feeds.js) · [数据测试](feeds.test.mjs) · [真实接口检查](smoke.py)

5 项离线检查通过，包括乱序、断流、回补、月份长度、时间重复和缺量。原型页面仍可独立打开。后续工作台复用本层。

## 03 · 结构识别与因果回放

[分析引擎](engine.js) · [可重复样本](demo.js) · [CSV 示例](example.csv) · [规则测试](engine.test.mjs)

运行 `node --test *.test.mjs`。示例的第 25、51 根构成压力，在第 53 根确认，第 67 根突破，第 73 根回踩或失效。测试逐根比对 90 组共 7200 个历史截面，另测反向、影线、缓冲、量缺失与观察到期。样本只定义 OHLCV，无预设事件。

规则按 [PRD](PRD.md) 第三版里程碑实现。每个新拐点取最近合格同类点。重叠的同侧活跃区保留先确认的一组。第一触点超出 120 根窗口就移除，已突破区域独立追踪十根。每个区最多一次回踩，回踩后仍可失效。按每根柱之前的 ATR 计算越界阈值。事件时间 t 为确认柱开盘时刻，事件只在该柱收盘后成立。绝对时间和来源由上层提供。默认价格步长为 0.01，可通过 analyse 第二参数修改。滚动窗口重载或行情源修订时按现有历史重算，尚无持久事件库。

## 04 · 图表渲染

[SVG 渲染器](chart.js) · [图表测试](chart.test.mjs)

按可视区绘制 K 线或收盘折线、成交量、MA10、最近支撑和压力、活动事件。空心圆指向拐点，色带从确认柱开始，密集标签避让，完整事件由工作台列表呈现。覆盖单根、等价、无量、小屏、图层开关与像素定位。累计 14 项通过。

## 05 · 可运行 Web 工作台

[页面](index.html) · [样式](style.css) · [交互](app.js) · [交互回归](ui.test.mjs)

可回放的 K 线、分时折线、图层、关键区间、事件与失效依据、筛选跳转、外部行情和本地导入已接通。手动浏览器检查中，BTC 示例的突破筛选跳至第 67 根，显示 2.08 倍相对成交量。切到其他来源时清空旧数据。回放中冻结推送，刷新可重连。外部来源只按需连接当前标的。股票与黄金 K 线需配套本机服务。

## 06 · 本机账户行情

[只读网关](server.py) · [测试](test_server.py) · [可选 SDK 版本](requirements-stock.txt) · [安装与数据口径](DATA.md)

Python 3.12 运行 7 项离线测试通过，包含 9 种周期的两类响应映射、来源限制、凭据缺失和错误脱敏。未用真实账户请求。静态网站本身没有账户访问能力。

## 07 · 可复现的分发文件

[打包脚本](build.py) · [免安装页面](KLineAtlas.html) · [网站压缩包](KLineAtlas-web.zip) · [校验值](SHA256SUMS)

2026-12-18，在只允许所有者访问的静态环境完成部署。发布目录仅含 ZIP 中的 9 份文件。未发布任何账户数据或网关。单文件 65,134 字节，静态包 64,372 字节。构建使用固定时间与文件白名单，空目录解包检查、脚本语法与 SHA-256 校验通过。HTML 可离线读图、回放和分析 CSV，连接外部行情仍需网络。

## 08 · 验收、自动化与维护

[工作流](.github/workflows/ci.yml) · [验收报告](TESTING.md) · [实测脚本](live_check.py) · [无价格采样](live-sample.json) · [版本清单](CHANGELOG.md) · [运行与回滚](RUNBOOK.md) · [贡献规范](CONTRIBUTING.md)

自动化覆盖 18 项前端与 7 项本机网关测试、旧版回归、分发文件重建。第一轮 CI 已通过。行情网络检查单独运行。主分支保留代码、设计、文档、样本和构建产物。公开仓库不保存访问令牌、个人导入的行情、私有部署标识和机器缓存。

## 09 · 多市场终端 v0.4.0-alpha.1

- [选源、接入与实测](SOURCES.md)、[同花顺适配器](hithink.py)、[合约测试](test_hithink.py) 和 [本机网关](server.py)。不需要在浏览器保存密钥。
- [行情层](market.js)、[预警规则](monitor.js)、[行情测试](market.test.mjs)、[预警测试](monitor.test.mjs) 和 [自选与流式采样](check_sources.py)。
- [终端逻辑](terminal.js)、[入口](index.html)、[样式](style.css)、[交互](app.js) 和 [端到端状态回归](ui.test.mjs)。运行方式与验收范围见 [README](README.md)、[数据契约](DATA.md)、[运行手册](RUNBOOK.md) 与 [测试](TESTING.md)。
- 单文件 HTML 共 99,947 字节，静态 ZIP 共 99,530 字节。沿用 [检查清单](SHA256SUMS) 和固定打包脚本。12 个文件已发布到仅所有者可访问的静态演示站。无用户行情记录、账户网关或密钥随站点发布。

前述 01 至 08 为早期阶段记录。现版的股票网页参考、自动轮询和多屏范围取代当时的单图限制。产品起点与初版截图保留原样。

## 10 · 自动连接与 USDT 永续 v0.5.0-alpha.1

[永续合约清单与来源](PERPETUALS.md) · [数据适配器](perps.js) · [市场目录](catalog.js) · [数据契约测试](perps.test.mjs) · [联网复测](check_perps.py) · [交互验证](ui.test.mjs) · [测试报告](TESTING.md)

新版启动直接加载 BTCUSDT 永续。13 个合约可按市场过滤，保留原来的 9 个外部行情标的。测试夹具和早期原型保留作开发记录。应用界面、单文件与部署目录不再提供合成行情。部署目录为 9 个 JS、HTML、CSS 与 LICENSE。单文件 105,782 字节，网站 ZIP 107,103 字节，校验见 [SHA256SUMS](SHA256SUMS)。私人站已完成升级，访问范围未变。

## 11 · 竖向主图与盘中解读 v0.6.0-alpha.1

[读图与计算口径](CHARTS.md) · [分时及观察计算](studies.js) · [图形与查价](chart.js) · [交互与解读](app.js) · [布局](style.css) · [验收范围](TESTING.md) · [部署](RUNBOOK.md)

完成紧凑报价、大图、触屏查价、分时双轴、累计均价、三条均线和可变化的盘中解读。保留全部已确认事件，避免把未收盘的变化写入历史。关联提交为 [计算与数据](https://github.com/Dotds/KLineAtlas/commit/527da266b5a43baff31c826632d098b2620a303b) 和 [应用、测试与发布文件](https://github.com/Dotds/KLineAtlas/commit/d5d2df42229fa0cf9739ea2b33c3198abd3c43ca)。

单文件 [KLineAtlas.html](KLineAtlas.html) 132,403 字节，静态包 [KLineAtlas-web.zip](KLineAtlas-web.zip) 133,839 字节，含 10 个 JS、HTML、CSS 和 LICENSE。私人站的部署输入与 ZIP 解压后的 13 个文件逐个比对一致。完整性见 [SHA256SUMS](SHA256SUMS)。回退时使用 v0.5.0-alpha.1 整包。

## 12 · 实心蜡烛与浅绿配色 v0.6.0-alpha.2

[配色与绘制](chart.js) · [样式](style.css) · [图表说明](CHARTS.md) · [测试](TESTING.md)

主图、大图和多屏统一改用实心蜡烛。调整绿色影线和成交量柱，保留价格文字对比度。单文件 132,578 字节，网站 ZIP 134,014 字节，完整性见 [SHA256SUMS](SHA256SUMS)。

## 13 · 统一币安合约与沪深股票搜索 v0.7.0-alpha.1

[合约元数据与匹配测试](https://github.com/Dotds/KLineAtlas/commit/99bc0a0121425b627fcf8b872f5e3eb3a172a455) · [行情推送、渲染与状态](https://github.com/Dotds/KLineAtlas/commit/580c4e9286d2f860e86fe42221ddf12dc09c92d2) · [沪深代码与本机配置](https://github.com/Dotds/KLineAtlas/commit/3035bf2cf324f5e30046a2af5921dc3e8a463a49)

[行情路由](ROUTING.md) · [沪深股票配置](DATA.md) · [合约清单](PERPETUALS.md) · [测试记录](TESTING.md) · [部署和回滚](RUNBOOK.md)

[单文件](KLineAtlas.html) 140,296 字节，[网页部署包](KLineAtlas-web.zip) 141,859 字节，校验见 [SHA256SUMS](SHA256SUMS)。私人站发布前逐一比对 ZIP 的 14 个文件与静态目录，全部一致。站点已升级，访问范围保持不变。回退可使用[前一版完整目录](https://github.com/Dotds/KLineAtlas/tree/26443491d41f74b99ae93479827bb51943c46573)。

## 14 · 产品规划与开发交接 1.0 · 2026-12-21

[设计总纲与十二版需求](product/README.md) · [19 页评审稿](product/KLineAtlas-Plan.pdf) · [开发交接包](product/KLineAtlas-Handoff.zip) · [接手手册](product/HANDOFF.md)

本次仅交付规划，应用仍为 v0.7.0-alpha.1。对照 21 项现状，建立 72 对需求与验收、14 个隔离场景、权限与数据契约。规划文档分阶段提交，依次为[现状](https://github.com/Dotds/KLineAtlas/commit/1ee6d1293dcc1857c020aeab9992f6a312358226)、[权限](https://github.com/Dotds/KLineAtlas/commit/d2a52940ea32a6911c2d932e804dc53387a5ff6d)、[版本需求](https://github.com/Dotds/KLineAtlas/commit/b241637bb9de91b51eecb8a5957638af80347f45)、[技术交接](https://github.com/Dotds/KLineAtlas/commit/e8bb0e103d616a02d7c74c9196c5b6a124b5c2e0)及[图文评审稿](https://github.com/Dotds/KLineAtlas/commit/d4a47fda743d874fb87edac09f9029cfaa0b450c)。

执行 `python3 product/plan.py --check --pack` 校验目录顺序、需求与验收映射、链接、JSON 和交接包。以上只校验文档，应用账户、按人授权、私人分组及后续功能均未上线。

## 15 · 受邀登录与会话隔离 v0.8.0-alpha.1

[服务说明](service/README.md) · [数据模型与行级安全](service/atlas_service/migrations/001_accounts.sql) · [登录流程与接口](service/atlas_service/app.py) · [测试](service/tests) · [版本记录](CHANGELOG.md)

新增独立的账户版服务 `service/`，个人版静态站与发布包不变。实现 v0.8 的六条需求：受邀加入、识别同一人、控制会话、撤销设备、安全换人、登录回跳。66 项自动化用例在真实 PostgreSQL、真实 HTTP 与 Chromium 上通过。

- 应用角色不拥有表，也没有绕过行级安全的权限；私人表按站点与本人隔离。
- 登录使用 OpenID Connect 授权码流程与 PKCE，会话只保存令牌摘要。
- 账户服务的 CI 作业已写入 `.github/workflows/ci.yml`，因推送通道缺少 workflows 权限尚未推送，需手动应用；真实身份提供方登录待域名与回调配置后验证。
- 合并前主分支基线仍为 v0.7.0-alpha.1。回退方式：移除 `service/` 与 CI 中新增的作业即可，个人版没有迁移。
