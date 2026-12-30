# 烛图 · 虚拟机版 0.10.0-alpha.41

## 从源码生成安装包

在仓库根目录执行 `python3.12 vm/package-release.py`，将生成的 `vm/KLineAtlas-VM.zip` 交给目标机。首次部署请先阅读文末的[安装步骤](#新虚拟机首次安装备忘)。虚拟机服务由 systemd 启动，采用独立服务账号，监听 `127.0.0.1:8742`，仅支持私有受信任环境。程序目录为 `/opt/klineatlas`。

支持 OKX 实盘只读配置和单个数字 QQ 邮箱收件人。源代码与安装包不含用户配置。监测依赖目标机直接访问所需的行情服务。只在账户和地区获准的范围内使用。数据不足或过期时暂停相关判断，不补发未经确认的交易提示。

## 在虚拟机上查看

使用虚拟机自己的管理员交互终端。避免共享终端、录屏或把访问码发到聊天里。

```sh
systemctl is-active klineatlas
systemctl is-enabled klineatlas
/usr/local/bin/atlasctl status
```

在虚拟机终端执行 `/usr/local/bin/atlasctl code` 获取访问码，使用虚拟机本机浏览器打开以下地址。Mac 的 127.0.0.1 指向 Mac 自己。没有开放公网端口。

| 页面 | 虚拟机本机地址 |
| --- | --- |
| 邮件状态、待发队列及最近 40 条事件 | http://127.0.0.1:8742/mail.html |
| 做 T、成本设置、手动减仓及结束记录 | http://127.0.0.1:8742/t.html |
| 看盘规则和站内收件箱 | http://127.0.0.1:8742/ |

在没有桌面浏览器的虚拟机上，仍可用上面的终端命令查状态。若已经有授权的 SSH 登录通道，可在 Mac 用 `ssh -N -L 127.0.0.1:8742:127.0.0.1:8742 用户@虚拟机地址` 临时转发虚拟机页面，用完按 Control-C。该部署没有创建 SSH 登录凭据或转发。

## 邮件

### 用自己的 QQ 邮箱发给自己

1. 在电脑上登录 [QQ 邮箱](https://mail.qq.com/)，在设置里找到 POP3/SMTP 或 IMAP/SMTP 服务，按提示开启 SMTP、完成身份验证并生成授权码。[操作参考](https://developer.cloud.tencent.com/article/2751298)
2. 在 Linux 虚拟机的管理员交互终端执行下方命令，按提示输入授权码并回车。粘贴时屏幕不显示字符。请勿输入 QQ 登录密码，也不要把授权码发给任何人或粘贴到聊天窗口。

```sh
/usr/local/bin/atlasctl qq
```

3. 该命令用同一 QQ 账号，通过 `smtp.qq.com` 的 465 端口发一封不含持仓数据的测试邮件。发件服务器确认接收后才会把授权码保存在服务账号独享的本机配置文件中，权限为 0600。后台会在一分钟内加载配置并处理队列，请留意历史提醒的触发时间。
4. 在 QQ 邮箱搜索「烛图 · 虚拟机邮件测试」，也检查垃圾箱。可以运行 `/usr/local/bin/atlasctl test` 重测已保存的配置。发件服务器接受邮件与实际收件需分别核实。
5. 如提示 AUTH，请核实授权码是否有效、是否属于收件 QQ 号。TEMPORARY 代表暂时未连接或服务繁忙。UNKNOWN 代表提交结果不确定，请先核对收件箱。

### 使用另一个发件账号

只用 QQ 收件无需授权 QQ 发件。若有可用的其他发件账号，在虚拟机终端执行 `/usr/local/bin/atlasctl mail`，按提示输入 SMTP 主机、端口、登录名、发件地址及授权码。465 使用 TLS，587 使用 STARTTLS。收件人保持不变。

## 提醒范围及状态

- 以 [OKX 账户配置](https://www.okx.com/docs-v5/zh/) 核对只读权限。做 T 只覆盖 USDT 永续多仓，监测 5 分、15 分、1 小时和 4 小时收盘。新持仓先建立基准。减仓需自己操作并记录实际成交均价，记录后仅跟踪这一轮选定周期的接回与失效。程序不下单。
- 看盘页支持价格上穿/下穿、结构和共振。应在虚拟机页面保存规则，Mac 原有浏览器本地规则和手工记录没有自动同步。一次性提醒触发后停用。静默时段仅影响页面提醒，仍会发邮件。按间隔轮询可能错过两次采样之间的短时波动。
- `monitor.okx.account=false` 代表未能核对账户，不能据此判断空仓。最近的 `monitor.okx.errors=0` 且有 `positions` 数字表示该次成功。看盘规则数量看 `enabled`，0 条时不代表币安行情可用。
- `mailConfigured` 是邮件配置校验结果。`waiting` 是排队和发送中的数量，`failed` 是待处理的数量。`lastSent` 只统计后台队列提交时间，不包含手工测试。遇到临时错误自动退避重试。结果不确定时不自动重发，请先核对收件箱。
- 数据异常持续约三分钟及恢复时，各生成一次状态提醒。无发件账号时只能排队。机器关机或整个服务停止期间不会主动发信。
- 管理员可用 `systemctl stop klineatlas` 暂停服务，`systemctl start klineatlas` 恢复。配置和队列分别在服务账户的 `.config/klineatlas` 与 `.local/state/klineatlas`，请勿公开或复制到共享目录。

## 行情网络如何核对

虚拟机和打开网页的机器可能使用不同的网络，需分别检查。

| 功能 | 网络要求 | 中断时会看到什么 |
| --- | --- | --- |
| OKX 持仓和做 T | 虚拟机能通过 HTTPS 访问 `www.okx.com`，账号只读权限有效 | 未同步时暂停判断，后台继续重试 |
| 币安价格、结构和共振提醒 | 虚拟机能通过 HTTPS 访问 `fapi.binance.com` | 受影响的规则无法确认，持续约三分钟生成异常提醒 |
| 看盘页的图表 | 打开看盘页的浏览器可访问 `fapi.binance.com` 的 HTTPS 与 `fstream.binance.com` 的 WSS | 图表可能空白或无法实时刷新 |
| QQ 邮件 | 虚拟机可访问 `smtp.qq.com` 的 465 端口，已通过 SMTP 登录 | 正常的行情监测可以继续，通知在本机排队或等待处理 |

本机页面是否能打开不能证明交易所接口可用。网络恢复后分别查看做 T 同步时间、启用的规则及邮件状态。浏览器端还应核对图表是否出现当前行情和实时更新。

## 可选维护工具

源码包附带独立脚本 `queue_admin.py`，无需修改已经运行的网页服务。安装脚本不会自动安装维护工具。仅在 `failed` 大于 0 时需要人工核对。先通过受保护的通道将脚本和校验清单放到虚拟机的管理员私有目录，按 `SHA256SUMS` 核对指纹，再在此目录的管理员终端运行以下命令。列表只展示待处理通知的编号、北京时间、状态、原因和标题。

```sh
atlas_queue_admin() {
    /usr/sbin/runuser -u klineatlas -- /usr/bin/python3 -I - "$@" < ./queue_admin.py
}
atlas_queue_admin list
```

请对照 QQ 收件箱、垃圾箱和通知时间核实。只有需要更改某一条时，选择维护时段执行 `systemctl stop klineatlas`，确保没有其他人在操作或重启服务。暂停期间无法实时检查持仓，普通待发邮件和发送中的邮件不允许手工处理。选下面一条命令，将「编号」替换为列表首列。

| 适用情况 | 命令 |
| --- | --- |
| 邮件被明确拒绝，已修正失败原因 | `atlas_queue_admin retry 编号` |
| 提交结果未知，已在邮箱找到该封邮件 | `atlas_queue_admin received 编号` |
| 提交结果未知，确认迟迟未收到并接受重复收件风险 | `atlas_queue_admin retry-missing 编号` |

操作成功或失败都请及时执行 `systemctl start klineatlas`，再用 `/usr/local/bin/atlasctl status` 核对。脚本只更新单条记录。重新入队的邮件由服务启动后发送，不按时间自动丢弃提醒。

## 新虚拟机首次安装备忘

已部署的实例无需重装。以下步骤只适用于独立的全新 CentOS 9 环境。需要 systemd、Node.js 22 以上、Python 3.9 以上和 OpenSSL 3，Mac 封装端使用 Python 3.12 及 OpenSSL 3。下列传输均使用已授权的受保护通道，完成后解除临时连接。

1. 在目标机管理员终端新建私有暂存目录。在这个目录下解压源码包，核对 `sha256sum -c SHA256SUMS`。确保文件属主为 root，目录中有 `install.sh`、`klineatlas.service` 和 `app`。先检查程序来源和文件指纹，再生成临时证书。

```sh
umask 077
stage=$(mktemp -d /root/.atlas-stage.XXXXXXXX)
cd "$stage"
# 解压并核对文件后，在目标机此处执行
openssl req -x509 -newkey rsa:3072 -nodes -subj /CN=atlas-onetime -keyout transport.key -out transport.crt -days 1
chmod 600 transport.key
openssl x509 -in transport.crt -noout -fingerprint -sha256
```

2. 只将公开证书 `transport.crt` 送回 Mac。临时私钥 `transport.key` 始终留在虚拟机。Mac 进入仓库的 vm 目录，用 `mkdir -m 700 .work` 新建私有目录，放入 `.work/transport.crt`，执行 `openssl x509 -in .work/transport.crt -noout -fingerprint -sha256`，与虚拟机终端显示的指纹逐字核对。
3. Mac 执行 `python3.12 -I seal.py`，输入已确认的数字 QQ 邮箱地址，回车后按 Control-D 结束标准输入。它只读取 `~/.okx/config.toml` 中的 `profiles.readonly` 实盘配置，要求文件权限 0600，生成 `.work/payload.b64`。不要传输原始配置。
4. 将 `.work/payload.b64` 上传到目标机暂存目录顶层的 `payload.b64`。在 Mac 用 `shasum -a 256 .work/payload.b64`，在目标机用 `sha256sum payload.b64`，核对两端一致。目标机执行 `chmod 600 payload.b64`，检查证书、私钥和密文均为 root 所有的单链接普通文件。
5. 在目标机暂存目录运行 `sh install.sh`，安装完成后核对服务和邮件授权。即使安装中断，也需清理本次生成的暂存私钥、密文和两端的临时目录。切勿删除已安装的 `/var/lib/klineatlas`。寄件授权只在虚拟机交互终端输入。
