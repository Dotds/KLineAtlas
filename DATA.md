# 数据来源和沪深行情配置

## 直接查看 A 股

在「看盘」的自选搜索框输入股票代码并选择结果，或在「数据源 → 添加品种」输入代码后点「添加并连接」。例如 `603728`、`sh603728` 和 `603728.SH` 会打开同一个沪市标的。匹配六位股票代码时，6 开头转沪市，0 或 3 开头转深市。该规则只为沪深股票设计，不覆盖北交所、指数、场内基金等全部代码。明确市场时优先写后缀。

默认选「沪深网页行情」，无需 API Key。浏览器直接向腾讯的网页接口取数，以 `603728.SH` 为例。

| 内容 | 来源 | 应用的检查频率 |
|---|---|---|
| 最新价、较昨收涨跌及可用盘口 | [qt.gtimg.cn](https://qt.gtimg.cn/q=sh603728) | 沪深港自选分组，每组最多 20 个。完成一组后约 20 秒再查下一组 |
| 分时与分钟 K | [ifzq.gtimg.cn](https://ifzq.gtimg.cn/appstock/app/kline/mkline?param=sh603728,m1,,320) | 主图约 60 秒，多屏约 75 秒。分时用 1 分钟收盘价，分钟 K 支持 1、5、15、30、60 分钟 |
| 日、周、月 K | [web.ifzq.gtimg.cn](https://web.ifzq.gtimg.cn/appstock/app/fqkline/get?param=sh603728,day,,,150,) | 主图约 60 秒，多屏约 75 秒，按不复权参数请求。港股网页图表只开放日周月 |

以上为成功返回到发起下次请求的等待时间。若有 35 个沪深港代码，一轮需要约 40 秒加两次请求耗时。上游可能已延迟，浏览器后台限频、网络和失败退避都会延长间隔。报价与图表独立取数，时间可能不同。快照无法提供逐笔变动或 Level-2。交易时段按工作日和常规午休估算，未考虑临时休市和节假日。常规时段的网页报价超过 90 秒标为延迟。分时均价旁的 ≈ 表示使用了估算，见[读图说明](CHARTS.md)。

## 在 Mac 上使用同花顺 Financial-API

需要具备对应权限的[同花顺 API Key](https://fuyao.aicubes.cn/admin/)。仅在本机运行这项功能，私有静态站和独立 HTML 无法代持密钥。Python 3.11+ 即可，无需额外 SDK。

1. 下载[完整仓库](https://github.com/Dotds/KLineAtlas)并进入根目录。在 macOS 的 zsh 终端逐行运行以下命令。第一行提示时输入密钥，输入不会回显。
2. 打开 <http://127.0.0.1:8080>，进入「数据源 → 同花顺 · A 股」。选择沪深股票，查看批次时间及日、周、月 K。需要分时图时切回「沪深网页行情」。
3. 完成后按 Ctrl+C 停止服务。使用 `unset HITHINK_FINANCE_API_KEY` 清除当前终端中的变量。旧配置 `HITHINK_API_KEY` 仍可用，新变量优先。

```zsh
read -rs 'HITHINK_FINANCE_API_KEY?同花顺 API Key：'
export HITHINK_FINANCE_API_KEY
python3 server.py
```

[同花顺接口](https://github.com/Hithink-Tech-Org/Financial-API/blob/main/docs/api/a-share/prices.md)由 [hithink.py](hithink.py) 在本机请求。批量快照走 `GET /api/a-share/prices/snapshot`，每组最多 20 个，完成后约 60 秒轮换。`timestamp` 表示该批最新的上游有效时间，单只股票最后成交时间可能更早。历史走 `GET /api/a-share/prices/historical-batch`，使用不复权参数，主图约 90 秒，多屏约 120 秒。末根保守标为未确认。同花顺模式下港股保留网页参考。

本机自检可打开 `/api/hithink?symbols=600519.SH,300750.SZ` 及 `/api/hithink?symbol=600519.SH&frame=1d`。提交问题时只记录状态和时间，不附凭据或原始行情。此版本以模拟响应测试了适配器，账户额度和行情时效需在授权环境核实。

## 长桥与本机边界

可在独立环境执行 `python3 -m pip install -r requirements-stock.txt`，通过本机凭据管理工具提供 `LONGBRIDGE_APP_KEY`、`LONGBRIDGE_APP_SECRET`、`LONGBRIDGE_ACCESS_TOKEN`，启动服务后选择「长桥 · 沪深港」。通过 [QuoteContext.candlesticks](https://open.longbridge.com/zh-CN/docs/quote/pull/candlestick) 查询不复权历史，按账户权限返回，末根保留为未确认。主要用于单图查询，主图约 90 秒再请求。例 `/api/bars?symbol=700.HK&frame=15m`。该模式不订阅股票推送。已通过模拟响应检查。

本机服务只在本机使用。不要通过隧道或代理开放，也不要把密钥写进网页、仓库、截图、命令历史或 Issue。常见错误包括参数不合法（400）、来源限制（403）、服务忙（429）、上游或解析错误（502）与依赖或配置缺失（503）。

## 币安合约、K 线和提醒

- 数字货币、黄金及美股相关品种统一使用[币安 USDT 永续](PERPETUALS.md)，无须配置交易密钥。[路由说明](ROUTING.md)列出可用合约、别名、更新和故障行为。旧版现货、黄金和美股数据工具保留作独立研究，当前看盘页不会调用它们来替代合约。
- 行情时间使用 UTC 毫秒。日周月股票采用来源日历标签，其他柱时间 `t` 指开盘时刻，`o,h,l,c` 为有限正数，`v` 为非负数或 null，`closed` 表示已收盘。币安成交额从历史下标 7 与增量 `k.q` 读取。分时均价只在成交量为正、成交额与高低价相容时使用该字段。
- 一次性到价提醒在两次有效报价穿越目标价时触发。合约快照、过期与断线时暂停，重连先建立基线。轮询可能漏掉短暂穿越。主图可以对距离有效支撑、压力区 0.3% 以内的价格发出提醒，仅用已确认柱判断结构事件。最近 50 条提醒保留于当前页面，关闭页面后停止工作。无自动交易。
- 配色、自选、目标和开关保存在当前浏览器。加载行情会向提供方发送品种代码。导入 CSV 时只在本机分析，最多 5000 根，表头 `time,open,high,low,close,volume`。时间需带时区或为 13 位时间戳，并严格递增。交易日历、复权与周期一致性由文件提供方核对。

## 验证与授权

[测试与网络检查](TESTING.md) · [部署和回滚](RUNBOOK.md) · [早期选源记录](SOURCES.md)。访问前核对所在地区与供应商使用条款。开源许可只覆盖本项目原创内容，公开展示、转发行情需另行核实数据许可。
