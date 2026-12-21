# 多人版实现约定与接口草案

**设计提案，尚未上线。** 本文供实现者估算和拆任务。数据模型是逻辑约束，路由是建议契约。MVP 先冻结 v0.8 至 v0.10 的身份、权限和自选接口，再写客户端。其余接口逐版细化。任何调整需保留[隔离规则](ACCESS.md)和外部行为。

## 1　先拆三种运行方式

| 模式 | 启动与信任边界 | 存储和连接 |
|---|---|---|
| 单文件或静态个人版 | 沿用现有构建白名单和公开来源 | 本机浏览器配置、本地 CSV。共用设备不提供跨人隔离，明确提示。 |
| 个人本机版 | 现有 server.py 继续只监听回环地址 | 使用本机进程密钥读取个人有权使用的历史或快照。不得给多人版复用该进程、账户或缓存。 |
| 多人账户版 | 新域名、同源 API、托管身份提供方、独立数据库 | 浏览器仅连本站，受控后端连接获准来源。鉴权前没有行情请求。禁用现有默认自选初始化和本机接口。 |

建议沿用现有原生 JS、SVG 和 Python 能力，新建 `service/`，采用常规 Python ASGI 框架、维护中的 OIDC 客户端、PostgreSQL 和版本化迁移。先单服务、事务发件箱和一个独立工作进程，负载报告证明需要时再引入共享消息系统。新增服务依赖独立锁定，禁止引入个人版构建。当前纯静态站不具备服务端和数据库条件，实施前要另行确定部署环境。

**前端改造顺序**　先将 app.js 和 terminal.js 的存储、当前用户、订阅管理提为边界。定义个人版与账户版两套实现。公共图表继续复用 engine.js、studies.js、chart.js。在账户模式中，目录只含已授权的搜索结果，`symbols` 数组下标只能当本次渲染位置。跨设备定位使用稳定品种 ID。行情页面切换必须取消前任请求和订阅。不得从浏览器提交用户编号来决定数据归属。

## 2　实体和约束

通用主键使用不可复用的 ID，时间采用 UTC。私人表统一包含 `site_id`、`owner_id`、`id`、`revision`、`created_at`、`updated_at`。站点中的 `owner_id` 对应成员的用户 ID。站主角色不等于私人记录的所有者。复合键必须有对应唯一约束。角色、管理审计和供应商许可另设专门的访问策略。

| 实体 | 关键字段 | 不变量 |
|---|---|---|
| sites / users / identities | site、user、issuer、subject、verified_at | 外部身份组合唯一。不得用显示名或邮箱关联私人记录。 |
| memberships | site_id、user_id、role、status、authz_version | 站点和用户唯一，角色取 member / admin / auditor / owner。一个有效站主。 |
| invitations / sessions | target_ref、expires_at、consumed_at、session_ref、last_active、revoked_at | 邀请一次性，服务端控制过期与撤销。会话引用不写入业务日志。 |
| grants / site_licenses | provider、market、instrument_scope、actions、effect、valid_from、valid_to、basis_ref | 授权按站点和成员分开。提供方、品种、动作和时限全部符合才可用。 |
| instruments | id、venue、kind、native_symbol、quote_ccy、tick、listing_epoch、status | 场所、工具类型、原始代码和上市批次联合唯一。更名保留历史，退市重用代码不能绑旧提醒。 |
| watchlist_state | site_id、owner_id、revision | 每位本人一行。首次创建默认组同事务。所有分组修改共用一个递增聚合版本。 |
| watchlists | name、normalized_name、position、is_default | 同一人的活动名称规范化后唯一，默认组恰好一个。名称去首尾空白、NFC、大小写折叠后比较，按可见字素计长。 |
| watchlist_items | list_id、instrument_id、position、saved_code | 父外键同时包含 site_id、owner_id 与 list_id。同组品种唯一。移出只删关联。 |
| changes / request_keys | revision、operation、resource_ref、expires_at | 变更记录含删除标识，30 日后整表刷新。幂等键按站点、本人、动作和路径隔离，保留 24 小时。 |
| drawings / indicator_profiles | series_key、anchors、params、created_visible_at | 私人所属字段不可变。图形存价格与时间坐标，模板独立版本。 |
| event_versions | scope、series_key、logical_id、rule_version、revision、as_known_at、supersedes | 许可允许才存档。公开市场证据严格按许可范围分开，个人计算记录附所有者。 |
| scan_runs / scan_results | scope_revision、cutoff、filters、state、reason | 结果属于本人任务。有效结果、未匹配和排除集互斥，授权变化重查。 |
| alert_rules / alert_state / occurrences | mode、armed_at、last_observation、cooldown、trigger_key | 报价越线按源事件编号去重，结构事件按逻辑 ID 去重。提交新状态和消息原子化。 |
| replay_sessions / journal_entries / entry_revisions | series_key、cursor、as_known_at、text、locked_at | 原稿不可覆盖，后续修订另行追加。以本人和父对象复合关联。 |
| audit_log / outbox / deletion_ledger | actor_ref、object_ref、reason、trace、kind、delivered_at | 普通账户无底表访问。审计仅追加，发件任务幂等，删除台账优先于恢复。 |

**数据库验收**　用户侧请求使用非表主角色，每事务设置站点和所有者上下文后才执行查询。行策略为 SELECT、INSERT、UPDATE、DELETE 分别验证。迁移使用独立受控身份。服务进程无表主与绕过权限。租用同一条连接轮流执行 A、B、无身份三次事务，结果应为 A 的记录、B 的记录和拒绝。批量作业同样按主体执行，不共享事务上下文。

## 3　第一阶段接口

账户端相对路径统一加 `/api/v1`。状态变更需要有效会话、来源检查和防跨站请求令牌。登录回调按身份协议独立校验。受保护响应禁止共享缓存。只对明确允许的字段赋值，禁止客户传入 `owner_id`、`site_id` 或管理字段来选择私人对象。

| 里程碑 | 方法与路径 | 参数和结果 |
|---|---|---|
| v0.8 | GET /auth/start、GET /auth/callback | 处理受邀登录，回跳目的地须在站内白名单。凭据只交给身份服务。 |
| v0.8 | GET /me、GET /me/sessions | 返回本人展示身份、当前角色、权限版本及本站设备摘要，不包含密钥和会话令牌。 |
| v0.8 | POST /logout、DELETE /me/sessions/{id} | 退出当前或全部本人会话，逐设备只接受本人会话引用。已撤销的重复退出无副作用。 |
| v0.8 | GET /me/preferences、PATCH /me/preferences | 首个隔离测试对象仅允许涨跌色偏好。本人新账号使用默认值，版本检查后修改。 |
| v0.9 | POST /admin/invitations、GET /admin/members | 返回当前角色允许管理的最少资料。管理员只能邀请普通成员，审计员无入口。 |
| v0.9 | PATCH /admin/members/{id}、PUT /admin/members/{id}/grants | 受控字段仅限获准的状态、角色或范围。再次验证，强制版本和原因。 |
| v0.9 | POST /admin/transfers、POST /admin/transfers/{id}/accept | 原站主发起，指定管理员接受。完成后撤销双方所有旧会话。 |
| v0.9 | GET /admin/audit、GET /me/capabilities | 返回脱敏审计或本人有效权限。请求域和角色决定可见字段。 |
| v0.9 | GET /instruments?q=、GET /bars、GET /quotes | 按权限先过滤再计数、分页或按精确 ID 取数。无来源授权不连接供应商。 |
| v0.10 | GET /me/watchlists | 返回组顺序、条目、状态、集合版本和 ETag。所有数据只属于当前身份。 |
| v0.10 | POST /me/watchlists、PATCH /me/watchlists/{id} | 建组、改名。返回最新版本。默认组名称保留。 |
| v0.10 | POST /me/watchlists/{id}/remove | 删除非默认组，明确传入独有项去向 default 或 detach。预演接口返回影响数。 |
| v0.10 | POST /me/watchlists/preview、POST /me/watchlists/batch | 预演只读。提交 add、copy、move、detach、remove_everywhere、order_items 或 order_lists，单批同一种动作。 |

### 一次可重试的批量收藏

A 在两个分组添加同一个精确品种。下面的组与标的 ID 仅用于契约测试。当前人由会话确定。例中省略浏览器会话与防跨站令牌。

```http
POST /api/v1/me/watchlists/batch HTTP/1.1
Content-Type: application/json
If-Match: "wl-17"
Idempotency-Key: demo-action-007

{"op":"add","list_ids":["g01","g02"],"instrument_ids":["i_xshg_603728"]}
```

```json
{"revision":18,"added_links":2,"added_distinct":1,"unchanged_links":0}
```

1. 先验证会话、主体、父组和动作权限。未知字段与空集合拒绝。同一用户、路径、操作和键的完全相同请求，在仍有权限时可返回首次回执，优先于旧版本判断。不能重放曾经有权的敏感正文。
2. 锁本人聚合记录。对比 If-Match，重查当前授权与所有目标归属。授权、批量和幂等校验要在并发提交时再次生效。
3. 普通批量添加最多 50 个不同代码。排序专用动作传入当前组全部 ID，最多 100 项，必须为原集合的排列。组顺序同理，上限 20。先合并重复，再检查每组 100、全局 200 和超限冲突。
4. 同事务完成写入、变更版本递增一次、保存回执与待发事件。纯重复的空操作返回原版本。任何失败不写半批。收到通知的其他设备只按本人版本取回数据。
5. 例如另一台设备已改成版本 19，旧请求使用**新键**提交 17 时返回 412。先回读、展示差异并让用户确认。客户端不得循环强制覆盖。

### 错误协议

统一返回 `code`、`message`、`trace_id` 和允许展示的 `details`。不回传上游正文。请求失败时禁止把对方存在性、分组名称或标的暴露给非所有者。

| HTTP | 语义与处理 |
|---|---|
| 400 / 422 | 未知字段、格式、步长、数量或上限不合法。返回本人可修正的字段。 |
| 401 | 失去会话或需再次认证。先锁屏，再恢复同一身份。 |
| 403 | 缺动作能力或策略不允许。行情无权统一给出不可用提示。 |
| 404 | 不存在、跨站点、他人的私人对象统一响应。与 403 区分。 |
| 409 / 412 / 428 | 业务冲突或幂等键异载荷、客户端版本过期、缺少必要版本条件。 |
| 429 / 503 | 配额耗尽按 Retry-After 等待，授权服务不可用时拒绝受保护请求。 |

## 4　第二阶段接口与行情语义

- v0.11　`GET /me/changes?since=`，增量超窗返回需全量同步的 410。WebSocket 通知只给当前身份发版本变更。共享设备换人后保留的旧游标必须失效。
- v0.12　`GET /feed-status`、`GET /calendar` 及同源 `/stream`。握手校验来源和当前会话。每次订阅与每次发送都校验品种、用途和最新权限。退出、暂停时断开。按来源设置并发、配额和退避。不同账号的供应商权限不可合并使用。
- v0.13 至 v0.14　`GET /bars?instrument_id=…&frame=…&before=…`，`before` 为排他开盘边界。`/me/layouts`、`/me/drawings` 和 `/me/templates` 使用本人版本条件更新。
- v0.15 至 v0.16　`GET /events?as_known_at=…`，`POST /me/scans`，`GET /me/scans/{id}`。事件按发生时间和当时可见时间双重过滤。允许部分结果但须标未完成。取消用 `POST /me/scans/{id}/cancel`。
- v0.17 至 v0.18　`/me/alerts`、`/me/inbox`、`/me/replays`、`/me/journal`。任务、正文、计数和附件全部按所有者隔离。后台规则基于有效成员和持续许可，退出浏览器仅终止页面订阅。账号停用或撤权必须停止后台处理。
- v1.0　`POST /me/exports`、`GET /me/exports/{id}/download`、`POST /me/deletion`。撤回删除用身份方再次认证后的专用恢复流程，仅允许在等待期内撤回。被停用账户不得借此进入普通业务接口。

**行情记录**　序列身份由精确品种、来源、价格类型、周期、复权、时段和规则输入版本组成。时间传输统一 UTC 毫秒，价格以十进制字符串或精确最小步数传输。记录 `open_at`、`end_exclusive`、`event_at`、`received_at`、`known_at`、`closed`、`source_revision` 和量额单位。时间未知用 null。`known_at` 表示本站首次取得该版本证据的时刻，不能把补录的历史当作当时已知。无法确定历史修订时间时，只允许标明「按当前数据重放」的复盘。

**质量计算**　每组按市场、来源、地区、权限档位统计。健康分母为应服务分钟，分子为数据连续且未超来源陈旧阈值的分钟。按支持的时段排除已证实休市与停牌，未知状态单列且不能算健康。完整率按可核验的同源应有收盘柱计算，去重后计数，重复另报。消息延迟只用校时后的可比时间，报告样本排除原因。先分活跃、非活跃和休市，再看分位数。
