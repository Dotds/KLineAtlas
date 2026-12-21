# 烛图账户版进度和验收记录

2026-12-21 · 0.10.0-alpha.1 · [PR #3](https://github.com/Dotds/KLineAtlas/pull/3) · [运行与恢复](../service/DEPLOY.md) · [复测命令](../TESTING.md)

基线依次为原个人版、已合并的邀请服务和 PR #2 的 4d1e6f4。本次分支保留上述提交。十二个里程碑的 72 项需求均有对应位置，下面按每版 1 至 6 的顺序列出。**代码可试用不等于该里程碑已通过发布验收。** 受控测试用独立的身份方、数据库和行情输入，生产代码没有演示行情回退。原始 PDF 和 BASELINE 是规划时的历史快照。

## 逐版对照

| 里程碑及需求 | 1 至 3 | 4 至 6 | 实现与测试入口 | 发布前仍需完成 |
|---|---|---|---|---|
| [v0.8](releases/v0.8.md) R08-1 至 R08-6 | 单次地址绑定邀请、签发方加主体、空闲与绝对超时 | 逐台撤销、跨标签清理、回跳白名单 | app.py、oidc.py，test_invites、test_sessions、test_browser、test_release | 真正身份方接入。30 轮同机换号与 10 次模拟页面恢复已测，需补实机休眠 |
| [v0.9](releases/v0.9.md) R09-1 至 R09-6 | 站主与管理员分工、按动作委派、限定品种并支持定时生效和拒绝项 | 返回前复核与断流、站主交接、变更审计 | management.py、authz.py、live.py，test_admin、test_authz、test_policy、test_live、test_tenants | 两站点五类身份的核心路径已测，补真实部署的跨站全矩阵和撤权延时分布。审计差异目前以动作和范围摘要为主 |
| [v0.10](releases/v0.10.md) R10-1 至 R10-6 | 空默认组、多组管理和删除预览、批量复制与移动 | 粘贴预览、版本化排序、失权项可移除 | watch.py、desk.js，test_watchlists、test_acceptance | 在目标站复测 10 人各 200 只。核验默认组已满时的删除提示与手机拖动体验 |
| [v0.11](releases/v0.11.md) R11-1 至 R11-6 | 本人勾选导出、旧别名转为合约后核对、幂等重试 | 变更号轮询与全量恢复、冲突提示、未保存离开提醒 | app.js、desk.js、watch.py，workbench.test.mjs、test_watchlists | 保存中、已保存和待重试按组显示。需在两台真实设备验证网络 P95 和旧格式导入边界 |
| [v0.12](releases/v0.12.md) R12-1 至 R12-6 | 来源、合约和时钟，站点许可交集和同名合约换代，推送、快照、延迟和过期 | 沪深港日历、缺口与争议处理、请求耗时分位数和健康分钟 | catalogue.py、sources.py、live.py、plot.js，test_sources、test_live | 需要站点许可、真实股票网关和交易日历。缺跨日持久统计和真实源到屏采集，单股停牌需核对供应商字段 |
| [v0.13](releases/v0.13.md) R13-1 至 R13-6 | 手机大图、十字线键盘控制、同标的最多四周期 | 同源翻页、手机桌面分开记忆、隐藏和高负载降频 | plot.js、desk.css、tools.js，test_desk、workbench.test.mjs | 已测四个视口。补 4 核 8 GB 老设备、真实触屏、连续拖动锚点和焦点恢复复测 |
| [v0.14](releases/v0.14.md) R14-1 至 R14-6 | 水平线、趋势线和矩形，锁定编辑与撤销，SMA、EMA、MACD | Wilder RSI、本人模板、手绘和系统信号分层 | tools.js、plot.js、research.py，workbench.test.mjs、test_research | 复核复权切换、参考数列的误差和 500 根双副图交互性能 |
| [v0.15](releases/v0.15.md) R15-1 至 R15-6 | 冻结双拐点规则、已收盘越界、回踩与失效 | 依据与量比、历史版本留存、按当前品种周期和状态检索 | engine.js、structure.cjs、research.py，engine.test.mjs、test_research | 当前由用户主动保存重新计算档案。需补规则多版本切换和持续归档的长期复核 |
| [v0.16](releases/v0.16.md) R16-1 至 R16-6 | 锁定分组与时间、事件与量能筛选、唯一排除原因 | 有限并发与取消、按时间和 ID 排序、个人条件模板 | research.py、panels.js，test_research、test_desk | 需在许可源对同一时点逐图比对，预热 50 个标的后测 20 轮 P95 |
| [v0.17](releases/v0.17.md) R17-1 至 R17-6 | 价格步长校验、穿越基线、已收盘新增事件 | 冷却和静默、私人收件箱、重试去重和撤权停用 | alerts.py、006–008、panels.js，test_research、test_release、tests/install.sh | 价格按采样点判断，短暂穿越可能漏报。需补中断区间历史、真实事件入箱 P95 和多种故障混合演练 |
| [v0.18](releases/v0.18.md) R18-1 至 R18-6 | 隐藏未来、原稿锁定后追加、逐步推进与确认揭晓 | 本地日期和标签筛选、版本摘要复核、删除和个人导出 | research.py、panels.js、privacy.py，test_acceptance、test_research | 已比对 100 组盲盘。跨休市推进和跨时区日历仍要验证，历史不匹配时只能查看原文 |
| [v1.0](releases/v1.0.md) R100-1 至 R100-6 | 许可到期提示、15 分钟导出、7 日注销撤回 | 隔离恢复脚本与演练、受控浏览器验证、交付档案和回退步骤 | maintenance.py、privacy.py、Dockerfile，test_release、test_desk | 未发布。尚缺五人实测、独立维护者复演、生产恢复目标、值守名单与分阶段观察 |

## 回归和隔离

服务实现位于 [atlas_service](https://github.com/Dotds/KLineAtlas/tree/feat/account-workspace/service/atlas_service)，页面脚本在其 static 子目录。下表是 [14 个隔离场景](ACCESS.md) 的回归入口。复核时逐行签收，不能据总测试数推断全场景通过。

| 场景 | 测试模块 | 复核重点 |
|---|---|---|
| ISO-01、02、03、05 | test_watchlists、test_research、test_policy、test_tenants、test_acceptance | 同一身份在两个站点有不同角色和自选，两人同股异组，跨人 ID 整批拒绝，管理员不读私人内容，审计只读 |
| ISO-04、07、12 | test_isolation、test_browser、test_release、test_desk | 连接池复用、双标签、换号、旧响应和页面恢复。需在目标浏览器实测系统休眠 |
| ISO-06、08 | test_authz、test_live、test_policy、test_research、test_sources | 逐动作、逐品种拒绝，撤权时中止订阅、扫描、提醒与导出。真实供应商在途数据另测 |
| ISO-09、10、13 | test_admin、test_invites、test_policy、test_reauth、test_security | 重复邀请、暂停、交接、审计事务和失效身份。需补真实身份服务故障演练 |
| ISO-11、14 | test_research、test_release | 导出跨人及超时、旧备份恢复、台账去除已删记录、旧提醒不恢复 |

## 发布条件与责任

1. 站主登记每一来源的集体展示、派生、留存、提醒范围和截止时间。无依据则停用。先在测试域名核对 OIDC 登录、多因素认证、撤回、权限隔离与管理审计。
2. 数据维护者按市场采集。股票 5 个活跃交易日、连续市场 7 天、每种推送至少 10,000 条。健康分钟至少 99.5%，完整柱至少 99.9%，有效推送到屏 P95 不超过 3 秒。当前不能用请求时长推断已满足。
3. 维护者复测低配设备和手机。至少 5 人独立走完登录、加入自选、辨认价型、找到突破和说明反证，至少 4 人在打开目标图后 60 秒内找出依据，全部人能辨认正股与永续。
4. 维护者在隔离环境演练最多丢失 15 分钟、4 小时恢复，核对删除台账、权限差异与任务停用，记录值守人和时间。先内部、再 10% 受邀者、最后全部合格成员，每批至少 24 小时。
5. 遇身份串用、越权、错误价型、泄漏未来数据时停止受影响入口，优先处理撤权和数据恢复。各版文档的功能开关是产品规划标识，当前以站点许可、成员授权、独立进程与入口控制开放范围。
