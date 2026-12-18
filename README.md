# 烛图 · KLineAtlas

**v0.3.0-alpha.1**　轻量的多市场 K 线分析与回放工具。点击一个突破，看清它在哪根柱得到确认、量能如何、何时失效。图表、计算与本地导入均在浏览器完成，无前端依赖。

[直接下载单文件 HTML](https://github.com/Dotds/KLineAtlas/raw/refs/heads/main/KLineAtlas.html) · [静态网站 ZIP](https://github.com/Dotds/KLineAtlas/raw/refs/heads/main/KLineAtlas-web.zip) · [完整交付记录](DELIVERY.md) · [产品需求 PDF](KLineAtlas-PRD-v0.1.pdf) · [MIT](LICENSE)

![烛图的初版设计，使用模拟行情](desk.png)

*上图为初版设计稿。当前版本通过通用规则从 OHLCV 动态计算，标记与价格区间可能不同。*

## 第一次复盘

1. 下载并打开 KLineAtlas.html，默认是 BTC/USDT 的 15 分钟示例。页面明确标注数据类型。按下「信号筛选 → 突破 → BTC 回看」回到第 67 根，之后的行情会被隐藏。
2. 点击下一根或聚焦图表后按方向键。到第 73 根时切换「回踩守住」与「跌回区间」，对比同一次突破的两种结局。点图中标签或事件记录，查看收盘阈值、相对量和失效条件。
3. 选择「导入 CSV」，用 [example.csv](example.csv) 验证自己的数据格式。最多 5000 根已收盘柱，时间含时区，不上传内容。也可从「数据源」添加市场代码或连接外部接口。

## 行情与适用范围

| 来源 | 当前可用能力 | 限制 |
|---|---|---|
| 示例 | 美股、沪深、港股、黄金、加密共 9 个标的，三种后续走势 | 合成数据，不同周期独立 |
| Binance 现货 | 浏览器按需获取最多 500 根历史并订阅更新 | 网络、地区和使用许可决定可用性。中断时暂停并回补 |
| Gold API | XAU 美元快照，有时间戳 | 单点报价不生成 K 线 |
| Longbridge 与 OANDA Practice | 本机按需读取股票或黄金历史 K 线 | 需自有账户和权限。已测模拟响应，待实账联调 |
| CSV | 任意市场按原始周期分析 | 交易日、复权与数据质量由提供者核对 |

分时取 1 分钟收盘折线，另有 1、5、15、30 分钟、1、4 小时、日、周、月 K。外部筛选仅分析当前序列。所有时间为 UTC 柱起点，半透明柱未确认。图表支持缩放、回放、均线、成交量和图层开关。当前规则按 0.01 价格步长估算，低价币和特殊最小报价单位需单独校准。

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
