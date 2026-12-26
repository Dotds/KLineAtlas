# 账户版安装、验收与恢复

适用分支 `feat/account-workspace`，服务版本 `0.10.0-alpha.1`。按单站单库部署。先在隔离测试站验收。当前发行物没有生产凭据、站点许可或预置行情。无行情授权仍可验收登录、成员管理和私人分组。

## 1　准备运行环境

从仓库根目录构建，`service/` 的上级需包含 `engine.js`、`chart.js`、`studies.js`。个人版单文件无法承载账号。数据库使用独立的 PostgreSQL 16 实例。准备支持 TLS 的反向代理、OIDC 身份方和受保护的配置目录。不要把真实配置、备份、目录合同、邀请链接或测试数据库发到 GitHub。

```sh
git clone --branch feat/account-workspace https://github.com/Dotds/KLineAtlas.git
cd KLineAtlas
git rev-parse HEAD
docker build -f service/Dockerfile -t atlas-account .
```

也可使用 Python 3.12 和 Node 22 直接启动。以下运维命令均在 `service/` 执行，容器工作目录已设置好。源码安装用下列命令。

```sh
cd service
python3.12 -m venv .venv
. .venv/bin/activate
python -m pip install -r requirements.lock
node --version
```

## 2　隔离凭据

用部署平台分别注入三套环境。连接串采用 `postgresql://角色:口令@主机:端口/库名`，保留字符按 URI 编码。已有角色不会被脚本重置口令，建库会调整同名角色权限，使用新建专用实例。容器内的回环地址指容器本身。

| 进程 | 所需变量 |
|---|---|
| 首次建库 | `ATLAS_ADMIN_DATABASE_URL` 指向管理库，`ATLAS_DB_NAME` 默认为 atlas，`ATLAS_DB_OWNER_PASSWORD`、`ATLAS_DB_APP_PASSWORD`，以及目标 `ATLAS_OWNER_DATABASE_URL` |
| 迁移、邀请、目录、维护 | `ATLAS_OWNER_DATABASE_URL` 用 atlas_owner 连接目标库，`ATLAS_SITE_SLUG` 如 atlas-cn，`ATLAS_ORIGIN` 为对外 HTTPS 源 |
| Web 和提醒 | `ATLAS_DATABASE_URL` 仅用 atlas_app，`ATLAS_SITE_SLUG`、`ATLAS_ORIGIN` 与上行一致，`ATLAS_OIDC_ISSUER`、`ATLAS_OIDC_CLIENT_ID`、按身份方要求设置 `ATLAS_OIDC_CLIENT_SECRET`，股票另需网关配置 |

OIDC 签发方目前只接受无路径的源。精确登记 `ATLAS_ORIGIN` 后接 `/auth/callback`，启用授权码、PKCE，范围默认 openid email profile。用测试身份核对 subject、已验证邮箱、auth_time 和本次认证。站主、管理员、审计员需在 amr 中返回 mfa。服务器与数据库先校时。仅在回环地址允许 HTTP。

## 3　建库与启动

备份旧库后先在副本验证升级。首次建库后移除超级用户和建库口令。已存在的站点跳过建库和首站主邀请。

```sh
python -m atlas_service.cli bootstrap-db
python -m atlas_service.cli migrate
python -m atlas_service.cli migrate
python -m atlas_service.cli init-site --name 烛图
python -m atlas_service.cli bootstrap-owner --email "$FIRST_OWNER_EMAIL"
```

第一次迁移应完成 001 至 008，第二次显示无新增。旧迁移校验和不一致直接暂停，核对之前部署的提交。站主邀请只交给指定收件人。用运行时环境分别启动以下两个常驻进程。

```sh
python -m uvicorn atlas_service.main:app --host 127.0.0.1 --port 8080 --no-server-header --no-access-log
```

```sh
python -m atlas_service.alerts
```

容器模式下，管理命令可用 `docker run --rm --env-file /secure/owner.env atlas-account python -m atlas_service.cli migrate` 形式执行。Web 和提醒只读取运行配置。

```sh
docker run -d --name atlas-web --restart unless-stopped --env-file /secure/runtime.env -p 127.0.0.1:8080:8080 atlas-account
docker run -d --name atlas-worker --restart unless-stopped --no-healthcheck --env-file /secure/runtime.env atlas-account python -m atlas_service.alerts
```

代理保留 Host、Origin 与 Cookie。关闭账号相关缓存、请求体与原始 URL 日志，屏蔽查询串和授权头。对 `/api/v1/live` 关闭响应缓冲并支持长连接。`/healthz` 只验证 Web 进程。打开 `/login`，完成邀请后进入 `/desk`，在「成员与权限」核对后台最近一分钟的轮询。每站一个提醒进程，数据库会话锁限制重复启动。每轮结束等待 3 秒，慢源会延长间隔，不能保证捕捉采样之间的短暂穿越。

## 4　按许可开通市场

`python -m atlas_service.catalogue /secure/sources.json` 用迁移身份运行。空配置可用 `{"stocks":[],"licenses":[],"calendar":[]}` 校验连通性。导入采用增量更新，移除配置中的一行不会撤销数据库旧许可。收回市场可将对应许可的 actions 更新为空数组，并核对同市场其他有效依据。更新后立即验证无权请求、流和后台任务。

| JSON 字段 | 数据要求 |
|---|---|
| binance | USDT 永续代码数组，或字符串 ALL。通过 exchangeInfo 核对状态、上市时间和价格步长。BTC、其他加密资产、黄金及美股相关品种只取可交易的对应合约。无匹配则保持不可用 |
| stocks | 每项含 id、provider、market（cn 或 hk）、kind（equity）、native_symbol、name、quote_ccy、tick、venue（XSHG、XSHE 或 XHKG）、source_epoch 字符串、listing_epoch 正整数。换代必须使用新 ID |
| licenses | 每条含 provider、market、actions、audience（site）、verified_at、valid_to、basis_ref。时间用带偏移的 ISO 8601，依据编号对应部署方留存材料。币安用 binance / perp。只录入真实获准的范围 |
| calendar | 每条含 venue、day（当地日期）、sessions 数组与 basis_ref。时段用 start、end 的 HH:MM 和 state，左闭右开。沪深用上海时区，港股用香港时区。交易段 open，另可标 auction、break、halted、closed。空数组代表核实休市，缺记录显示待核实 |

逐项分配 discover、watch、quote、bars、depth、derive、store、notify、export。成员授权和站点许可同时满足才生效，拒绝优先。新用户从空自选开始。管理员先由站主限定委派范围。首次试用用一个小目录、两个普通成员和一名管理员，给甲乙各一个不同品种及一个公共品种。核对搜索、加入、改名、撤销、重登与管理员视图。

### 股票上游接口

部署者将可用于多人展示的沪深港供应商适配到只读服务。设置 `ATLAS_STOCK_GATEWAY` 为 HTTPS 基址，`ATLAS_STOCK_TOKEN` 为仅服务端使用的 Bearer 凭据。未提供具体供应商的站点凭据，当前交付含下游调用与校验，供应商侧网关需独立部署。个人版账户不能直接复用为站点许可。

三个 GET 均带 provider、venue、symbol、frame、before、epoch。before 为空或 UTC 毫秒上界。所有响应返回准确的 instrument_id。时间为 Unix 毫秒，固定延迟用 delay_ms 表明。网关不得自行填补停牌空档。

| 路径 | 返回字段 |
|---|---|
| /quote | price、t、clock（trade 或 batch）、basis（last）、delay_ms。批次时间不用于价格穿越提醒 |
| /bars | bars 数组，元素含 t、end（不含）、o、h、l、c、v、closed。按授权的原始周期返回。完整性可核对才给 complete=true。延迟和不完整序列禁用确认 |
| /depth | t、clock（book 或 batch）、bids、asks，各档为价格与数量二元数组 |

币安目录和历史通过 REST，前台活动图用同步核权的组合流，断流时显示快照或异常。列表只轮询视区内最多 12 个品种。管理页的请求 P50、P95、P99 来自单个进程每组最近 2,000 次请求，不能当成源到屏延迟。跨交易日采集和真实性核验见 [发布条件](../product/releases/v0.12.md)。

## 5　维护和隔离恢复

1. 专用维护进程每小时运行 `python -m atlas_service.maintenance cleanup`。处理过期认证请求、短期作业、增量与等待期满的注销。注销 7 日内可重新认证撤回。站主需先完成交接。
2. 每次清理后立即将 `python -m atlas_service.maintenance ledger` 的输出写到独立、受限、可追溯的存储，成功后原子换名。删除台账含标识符，按敏感数据处理。备份同时保留许可、停用和授权变更记录，单独设置访问控制。
3. 在有 PostgreSQL 客户端的受控主机用 `pg_dump -Fc -f /secure/atlas.pg` 备份。通过受保护的连接配置选择源库。生产另配持续归档、加密及告警并实测恢复点。禁止只依赖每日全量副本。
4. 断开公网、行情、Web 与提醒。建立独立空库和对应角色，核对连接目标后用 `pg_restore --exit-on-error -d atlas_recovery /secure/atlas.pg` 恢复。把 owner 连接指向该隔离库，执行迁移。最新独立删除台账缺失时保持隔离。
5. 仅在上述隔离库执行 `ATLAS_ISOLATED=1 python -m atlas_service.maintenance restore-isolated < /secure/ledger.json`。重放删除，旧会话、邀请、临时任务及提醒失效，已存许可需重新核验。检查活动站主唯一、已删身份不可登录、抽样计数、历史权限变动和未发任务。遇站主冲突先人工核对交接。
6. 重核站点范围和每位成员权限，在关闭外连的状态下验收。重新导入核准许可、受控放量，提醒由本人恢复。升级失败时关闭入口和提醒，保全新旧库，在隔离环境恢复匹配提交与备份。禁止用旧授权逻辑接管升级后的库。

值守时平台维护者负责备份、告警和恢复演练，站主负责许可与角色，数据维护者负责日历、上游及差异复核。真实值守名单放在内部系统。生产前需按 [发布清单](../product/PROGRESS.md) 完成外部验收。
