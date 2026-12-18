# 从本地看图到发布网站

## 三种运行方式

| 目标 | 操作 | 能力 |
|---|---|---|
| 不安装运行环境 | 从仓库下载 KLineAtlas.html 并用现代浏览器打开 | 自动连接行情、CSV、回放。文件来源的跨域请求可能被浏览器限制 |
| 个人研究 | 克隆仓库，根目录启动 `python3 server.py`，打开 <http://127.0.0.1:8080> | 上述能力、实时公共行情、带授权的本机历史快照 |
| 静态托管 | 将 KLineAtlas-web.zip 解压到托管目录，首页为 index.html | 浏览器直接向公开接口发请求。没有账户网关、账户密钥或行情转发服务 |

推荐 Node.js 22+、Python 3.12。账户配置参阅 [DATA.md](DATA.md)。公开行情连接需符合供应商条款。公开演示若未获得行情展示许可，请仅使用本地 CSV，并在站点层阻止对外连接。

## 私人启动

```sh
git clone https://github.com/Dotds/KLineAtlas.git
cd KLineAtlas
python3 -m venv .venv
source .venv/bin/activate
python3 server.py
```

端口冲突时用 `ATLAS_PORT=8090 python3 server.py`。按 Ctrl+C 停止。长桥访问可在同一环境安装 `python3 -m pip install -r requirements-stock.txt` 后按数据说明注入配置再启动。同花顺与黄金 Practice 接口仅使用 Python 标准库。没有账户可直接导入自有 OHLCV。

## 静态部署

1. 选择已通过 [CI](https://github.com/Dotds/KLineAtlas/actions) 的提交，下载对应 ZIP 与 SHA256SUMS。可用 `shasum -a 256 KLineAtlas-web.zip` 与清单比较。解压后根目录有 index.html、style.css、10 个 JS、LICENSE。升级时移除旧版 demo.js 和 example.csv，使用全新目录解压。
2. 把这 13 个文件作为同一批静态资源发布。支持子目录，资源使用相对路径。使用 HTTPS，JavaScript 类型为 text/javascript，CSS 为 text/css。保持 ETag 或短缓存并同时更新所有文件。禁止目录列表。全程无需后端构建或数据库。
3. 若使用 GitHub Pages，可将这 12 份文件作为独立 Pages 部署产物，或把它们放到专用发布分支根目录，选择该分支的根目录。当前仓库 CI 只校验，未自动向公众部署。网站托管方的配置由部署者决定。
4. 启动时自动请求外部行情。私人站若使用 CSP，connect-src 仅按需放行同源、https://fapi.binance.com、wss://fstream.binance.com、https://data-api.binance.vision、wss://data-stream.binance.vision、https://api.gold-api.com、https://qt.gtimg.cn、https://ifzq.gtimg.cn、https://web.ifzq.gtimg.cn。静态页面不可连接持有私人凭据的远程代理。做纯离线演示可设 `connect-src 'none'`。
5. 验收首页、图表和「数据源」页。默认应为 BTCUSDT 永续 15 分钟。筛选 USDT 永续应有 13 项，切到 MON 检查六位小数和五档，切回 BTC 现货时资金费率应消失。导入仓库测试用的 example.csv 应有 80 根。网络异常时检查状态文案，不能看到旧价格伪装成新行情。

6. 进入 PONSUSDT 永续的 15 分钟图，确认 MA5、MA10、MA20 与成交量出现。大图模式应保留状态栏，退出后恢复自选与解读。点「分时」检查最新价、均价、基准和右侧百分比。连续市场点 ＋ 后从 6 小时变为 3 小时。无网络时先查状态，不期待推送。
7. 若浏览器提示 AtlasStudies 未定义，检查静态目录是否完整、浏览器是否缓存前一版本的 index.html，确认 studies.js 在 engine.js 之后、chart.js 之前加载。回滚需恢复上一提交的整包。

## 运行和故障处理

| 现象 | 处理 |
|---|---|
| 空白或缺少样式 | 确认发布目录、MIME 类型和缓存，刷新并核对同一提交的全部静态文件 |
| 历史加载慢或连接反复暂停 | 检查网络许可、服务商地区、CSP、系统时钟。页面通过历史接口重新核对缺口，仍失败时改用本地文件 |
| 永续未连接 | 核对本地网络、地区、CSP 与系统时钟。合约与现货域名不同。K 线重载时留意「上次图表」与「图表暂停」。拒绝访问时停止请求该历史接口，可改用自有 CSV |
| 股票有报价但没有图 | 报价与图表来自不同接口。检查状态、周期和来源时间。日线曾返回 HTTP 501，系统会退避重试。也可改用本机授权源或 CSV |
| 预警未触发 | 首个样本仅建基线。确认未进入回放，页面仍打开，报价为有效推送或新鲜快照。收盘信号只在主图确认。检查来源时区和轮询间隔 |
| CSV 报错 | 对照 example.csv 核对表头、价格高低范围、递增时间和时区。不要填未来时间或尚未完成的 K 线 |
| 股票或黄金提示无本机服务 | 确认进入本机网址，检查所需环境变量与安装版本。可通过 400、429、502、503 区分原因 |
| 复盘与其他终端不同 | 对比交易场所、时区、复权、交易时段、来源更新时间和规则步长。不要将单个报价补成蜡烛 |

## 回滚

保留上一版完整部署目录和校验值。发布异常时切回上一版目录，清理旧缓存，按上述步骤复测。私人服务先停止，另建工作目录检出选定的正常版本，重建虚拟环境后再启动。不要将私密文件放进 Web 目录。回滚无需数据库迁移。本地保存包含配色偏好、新增代码、目标价和预警开关，导入行情随页面关闭清除。
