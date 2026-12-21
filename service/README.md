# 烛图账户版服务（v0.8）

邀请制登录、会话与身份隔离的只读服务。本目录与个人版静态站相互独立：个人版仍由 `index.html`、`server.py` 与 `build.py` 组成，不依赖这里的任何文件；账户版不读取个人版的 `atlas.v3` 与 `atlas.monitor.v4`。

现有 `server.py` 是单人本机网关，不是多人服务，不要把它用于账户版。

## 已实现范围

| 需求 | 内容 |
|---|---|
| R08-1 受邀加入 | 一次性邀请、24 小时过期、绑定站点与受邀地址 |
| R08-2 识别同一人 | 签发方与主体唯一绑定，首次加入才建档 |
| R08-3 控制会话 | 空闲 30 分钟锁定、绝对上限 12 小时、敏感操作再次认证 |
| R08-4 撤销设备 | 会话列表、逐台撤销、退出全部 |
| R08-5 安全换人 | 退出即撤销、跨标签广播失效、清空本地状态、丢弃过期响应 |
| R08-6 登录回跳 | 只保存已登记的本站路径，未知路径回到本人首页 |

尚未包含行情接口、自选与分组、管理接口和后台任务。签发邀请在 v0.8 只能通过部署命令行完成，管理页面属于 v0.9。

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

Python 3.11 及以上。安装 `requirements.lock`；测试另装 `requirements-dev.txt`；浏览器用例另装 `requirements-browser.txt` 并执行 `python -m playwright install chromium`。这些依赖只属于账户版，不进入个人版构建白名单。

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

```sh
cd service
python -m atlas_service.cli bootstrap-db
python -m atlas_service.cli migrate
python -m atlas_service.cli init-site --name 烛图
python -m atlas_service.cli bootstrap-owner --email you@example.com
python -m atlas_service.cli invite --email friend@example.com
python -m uvicorn atlas_service.main:app --host 127.0.0.1 --port 8080 --no-server-header --no-access-log
```

`bootstrap-owner` 与 `invite` 会打印一次性邀请链接。服务本身不终止 TLS，生产环境需放在同源 HTTPS 反向代理之后，并保持 `ATLAS_ORIGIN` 与对外地址一致。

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
export ATLAS_DB_OWNER_PASSWORD=...
export ATLAS_DB_APP_PASSWORD=...
python -m pytest
python -m pytest -m "not browser"
```

测试会在超级用户连接上新建独立数据库并执行迁移，结束后删除。身份提供方由 `tests/oidc_stub.py` 在本机提供，不访问外部网络。

## 已知限制

- 真实身份提供方的登录尚未验证：需要域名与回调配置。目前只在受控测试环境用标准 OIDC 测试提供方验证了适配器。
- 只在 Python 3.11 上运行过；仓库推荐 3.12，本服务尚未在该版本上验证。
- 行情来源尚未接入：数据接口在没有来源时返回 503，真实来源与许可在 v0.12 处理。站点许可与品种目录由部署期直接写入数据库。
- 单进程、单站点，没有后台任务。授权事务表只增不删，需要定期清理。
- 登录限流按来源地址计数。部署在反向代理之后时，所有请求会共用代理地址的额度，需按实际来源调整 `ATLAS_AUTH_RATE_PER_MINUTE`。

### 账户版后续开发分支

迁移 003 增加站主角色管理和独立委派。部署前先在副本运行 migrate，身份方需要在 ID 令牌返回本次 auth_time，管理角色需要 amr 中的 mfa。首次接入先通过身份方测试账号核验。更换角色会使原会话、授权和委派失效。不要回退到缺少范围校验的旧服务，回退时停止账户版入口并保留数据库。
