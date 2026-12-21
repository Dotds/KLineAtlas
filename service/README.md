# 烛图账户版服务　0.10.0-alpha.1

[从空环境部署、接入和恢复](DEPLOY.md) · [需求和证据](../product/PROGRESS.md) · [复测](../TESTING.md)

工作台入口为 `/desk`。受邀后使用本人身份登录，默认空自选，管理员只管理权限和身份。个人版仍由根目录构建，账户版不会自动上传个人版浏览器数据。使用「导出所选」和「导入本人代码」显式迁移。两种服务请分别部署。

## 账户版能力

| 版本 | 入口和主要实现 |
|---|---|
| v0.9 | 管理、邀请、委派与审计，见 management.py、authz.py |
| v0.10–11 | 自选、批量预览、分组与同步，见 private.py、watch.py |
| v0.12 | 来源、目录、流与市场时段，见 sources.py、catalogue.py、live.py |
| v0.13–14 | 看盘、联动、指标和个人画线，见 static/desk.js、plot.js、tools.js |
| v0.15–18 | 结构档案、跨组筛选、站内提醒、盲盘笔记，见 research.py、structure.cjs、alerts.py、static/panels.js |
| v1.0 预研 | 个人导出、注销、恢复，见 privacy.py、maintenance.py。正式放行待验收 |

## v0.8 登录基础

| 需求 | 内容 |
|---|---|
| R08-1 受邀加入 | 一次性邀请、24 小时过期、绑定站点与受邀地址 |
| R08-2 识别同一人 | 签发方与主体唯一绑定，首次加入才建档 |
| R08-3 控制会话 | 空闲 30 分钟锁定、绝对上限 12 小时、敏感操作再次认证 |
| R08-4 撤销设备 | 会话列表、逐台撤销、退出全部 |
| R08-5 安全换人 | 退出即撤销、跨标签广播失效、清空本地状态、丢弃过期响应 |
| R08-6 登录回跳 | 只保存已登记的本站路径，未知路径回到本人首页 |

## 目录

```
atlas_service/
  app.py          路由、会话校验、登录流程
  oidc.py         OpenID Connect 授权码流程（PKCE）
  db.py           连接池与事务上下文
  migrate.py      版本化迁移
  admin.py        部署期管理操作
  cli.py          命令行
  pages.py        服务端渲染页面
  static/         账户版页面脚本
  migrations/     SQL 迁移
tests/            真实 PostgreSQL 与真实 HTTP 的测试，含浏览器双上下文
```

## 依赖

验证环境使用 Python 3.12、Node 22、PostgreSQL 16 及其客户端工具。安装 `requirements.lock`；测试另装 `requirements-dev.txt`；浏览器用例另装 `requirements-browser.txt` 并执行 `python -m playwright install chromium`。这些依赖只属于账户版，不进入个人版构建白名单。

## 配置

| 变量 | 说明 |
|---|---|
| `ATLAS_DATABASE_URL` | 应用角色 `atlas_app` 的连接串 |
| `ATLAS_ORIGIN` | 站点对外来源，如 `https://atlas.example.com`；http 只允许回环地址 |
| `ATLAS_SITE_SLUG` | 本服务承载的站点标识 |
| `ATLAS_OIDC_ISSUER` | 身份提供方签发方，必须与发现文档一致 |
| `ATLAS_OIDC_CLIENT_ID`、`ATLAS_OIDC_CLIENT_SECRET` | 客户端凭据 |
| `ATLAS_SESSION_IDLE_SECONDS` | 空闲锁定，默认 1800 |
| `ATLAS_SESSION_MAX_SECONDS` | 会话绝对上限，默认 43200 |
| `ATLAS_STEP_UP_SECONDS` | 敏感操作再次认证的有效期，默认 300 |
| `ATLAS_INVITE_TTL_SECONDS` | 邀请有效期，默认 86400 |

部署期另用 `ATLAS_ADMIN_DATABASE_URL`（超级用户）、`ATLAS_OWNER_DATABASE_URL`（`atlas_owner`）、`ATLAS_DB_NAME`、`ATLAS_DB_OWNER_PASSWORD`、`ATLAS_DB_APP_PASSWORD` 与 `ATLAS_SITE_NAME`。

## 部署

按[部署手册](DEPLOY.md)完成建库、两次迁移核对、首站主邀请、工作进程与维护调度。身份方的真实回调与各市场许可分开验收。

## 接口

| 方法与路径 | 用途 |
|---|---|
| `GET /login` | 登录页 |
| `GET /auth/start?invite=` | 加入站点前的核对页；先跳到不带查询串的地址，令牌换成短时 Cookie |
| `POST /auth/begin` | 发起授权码流程；只有确认页表单（`from_join`）或显式令牌才按加入处理 |
| `GET /auth/callback` | 身份提供方回调 |
| `GET /auth/step-up` | 再次确认身份 |
| `GET /api/v1/me`、`GET /api/v1/me/sessions` | 本人身份与设备 |
| `POST /api/v1/me/touch` | 记录用户动作 |
| `POST /api/v1/logout` | 退出当前或全部设备 |
| `DELETE /api/v1/me/sessions/{id}` | 撤销本人某一台设备 |
| `GET /api/v1/me/preferences`、`PATCH /api/v1/me/preferences` | 涨跌配色偏好 |
| `GET /api/v1/me/capabilities` | 本人有效行情授权与授权版本 |
| `GET /api/v1/instruments`、`GET /api/v1/quotes`、`GET /api/v1/bars`、`GET /api/v1/depth` | 品种搜索、报价、历史与盘口；先核对授权再取数 |
| `GET /api/v1/admin/members`、`PATCH /api/v1/admin/members/{id}`、`PUT /api/v1/admin/members/{id}/grants` | 成员、状态与授权管理 |
| `POST /api/v1/admin/invitations`、`GET /api/v1/admin/audit` | 邀请与审计 |
| `POST /api/v1/admin/transfers`、`POST /api/v1/admin/transfers/{id}/accept`、`DELETE /api/v1/admin/transfers/{id}` | 站主交接 |
| `GET /desk`、`GET /api/v1/live` | 工作台、当前永续合约的流 |
| `/api/v1/me/watchlists`、`/me/changes` | 本人分组、预览、批量操作与同步 |
| `/api/v1/me/settings/{kind}`、`/me/events`、`/me/scans` | 个人配置、结构档案与筛选任务 |
| `/api/v1/me/alerts`、`/me/inbox`、`/me/journal`、`/me/replay` | 本人提醒、消息、笔记、回放 |
| `/api/v1/me/privacy`、`/me/withdraw`、`/me/export/{key}` | 本人导出、申请注销、撤回 |
| `/api/v1/admin/status`、`/admin/directory` | 来源健康、轮询状态与授权目录 |

上表简写的 /me 和 /admin 均以 /api/v1 开头。具体方法和分支见 [app.py](atlas_service/app.py)。私人写入需携带会话绑定的防跨站请求令牌，版本化操作需 If-Match，客户端应先刷新再决定如何处理冲突。

## 安全设计

- 应用角色不拥有任何表，没有绕过行级安全的权限；所有表启用并强制行级安全，读取与写入都按事务上下文检查。
- 上下文用 `set_config(..., true)` 写入，只在本事务内有效，连接归还连接池前自动失效。
- 跨用户的登录写入只通过两个 `SECURITY DEFINER` 函数完成：邀请核对与登录落库。
- 会话只保存令牌摘要；Cookie 为 HttpOnly、SameSite=Lax，HTTPS 下使用 `__Host-` 前缀。
- 状态变更要求同源 `Origin` 与会话绑定的防跨站请求令牌。
- 授权码流程使用 PKCE、state 与 nonce；state 只能消费一次并与浏览器绑定。
- 退出请求失败（离线或被拒）时，退出标记 Cookie 留在浏览器；服务器下次收到带标记的请求即撤销会话，刷新或新标签页都看不到上一位使用者。标记不携带权限，被伪造的后果只是会话结束。
- 部署入口关闭 uvicorn 的原始访问日志（它会记录完整地址），改由应用输出方法、脱敏后的路由形状、状态与追踪号，不记录查询串、请求体、令牌或会话引用。反向代理默认记录完整地址，需自行配置。

## 测试

```sh
cd service
export ATLAS_TEST_ADMIN_URL=postgresql://postgres@127.0.0.1:5432/postgres
python -m pytest
python -m pytest -m "not browser"
```

测试会在超级用户连接上新建独立数据库并执行迁移，结束后删除。身份提供方由 `tests/oidc_stub.py` 在本机提供，不访问外部网络。

## 已知限制

- 真实身份服务和获授权的行情网关需要在目标站逐项验证。测试身份方只供隔离测试使用。
- 单站、单库、一个提醒进程。质量报告以进程为单位，重启会清空统计。采样式价格提醒可能错过两个采样点之间的穿越。
- 反向代理后的登录限流会按来源地址合并，需要按站点入口调整并监测。值守、备份、删除台账和维护计划由部署者配置。
