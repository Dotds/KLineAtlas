# OKX 只读持仓与本机做 T

在可信的单用户 Mac 上运行。需 Node.js 22.12 以上、npm、Python 3.12 和可直接访问的 OKX 服务。仅在获准的地区和账户上使用。先在仓库根目录安装锁定的依赖。

```sh
npm ci --prefix okx --ignore-scripts --no-audit --no-fund
```

1. 仅创建同时禁用交易和提币的读取密钥。已有 `~/.okx/config.toml` 时请检查实盘配置名为 `readonly`，文件权限为 0600。不要把配置放到仓库内。
2. 首次配置可在 Mac 交互式终端运行 `./okx/setup/OKX只读配置.command`。按向导选择正确站点和实盘，配置名输入 `readonly`。认证字段隐藏输入。脚本拒绝覆盖已有配置。
3. 双击 `preview/启动烛图做T.command` 或从仓库根目录执行该脚本。页面位于 <http://127.0.0.1:8741/t.html>。保留启动窗口，用 Control-C 或配套停止脚本退出。不要公开或转发此端口。网页只展示适用的 USDT 永续多仓，更多细节见[做 T 信号](../preview/T-SIGNALS.md)。
4. 需要独立的持仓工具时，可用 `okx/positions` 的绝对路径作为 MCP stdio 启动命令。只暴露 `get_contract_positions`，返回非零永续及交割合约持仓。返回值包含私人信息，仅供受信任的本机客户端使用。

服务先检查配置文件，再通过只读模式核对账户权限，只接受单独的 `read_only`。异常时停止读取。程序不提供交易、提币和改写账户的接口。

## 离线检查

```sh
node --test okx/positions.test.mjs preview/t-*.test.mjs
cd okx/setup
for mode in live demo cancel; do python3.12 -I verify-launch.py "$mode"; done
```

向导测试使用临时主目录、模拟输入和伪终端，不会读取个人配置。
