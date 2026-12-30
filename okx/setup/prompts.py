"""Show only fixed labels from the installed 1.5.3 init wizard's stdout."""
import os
import sys
import subprocess

prompts = [
    ("站点 (1/2/3, 默认: 1): ", "1/6  选择账户注册站点  1 全球　2 欧洲经济区　3 美国　4 土耳其"),
    ("使用模拟盘？(Y/n) ", "2/6  使用模拟盘？查看真实持仓请输小写 n 再回车"),
    ("Profile 名称 (默认: okx-prod): ", "3/6  配置名称请输入 readonly 再回车"),
    ("API Key: ", "4/6  输入 API Key"),
    ("Secret Key: ", "5/6  输入 Secret Key"),
    ("Passphrase: ", "6/6  输入创建 API 时自设的 Passphrase（密码短语）"),
]
def wizard():
    # The official CLI inherits the terminal directly. This process handles
    # only its output and never reads typed credentials from the terminal.
    with subprocess.Popen(
        ["node", sys.argv[1], "config", "init", "--lang", "zh"],
        env={"HOME": os.environ["HOME"], "PATH": os.environ["PATH"], "OKX_UPDATE_CHECK": "false"},
        stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, bufsize=0,
    ) as cli:
        try:
            for token, label in prompts:
                tail = b""
                target = token.encode()
                while not tail.endswith(target):
                    b = cli.stdout.read(1)
                    if not b:
                        return 1
                    tail = (tail + b)[-128:]
                    if tail.endswith("Profile 名称 (默认: okx-demo): ".encode()):
                        print("\n你选中了模拟盘，还未写入凭证。请重新选择站点，第二项输入 n。")
                        return 2
                print("\n" + label + "  › ", end="", flush=True)
            while cli.stdout.read(4096):
                pass
            return cli.wait()
        finally:
            if cli.poll() is None:
                cli.terminate()

try:
    result = wizard()
    if result == 2:
        result = wizard()
    sys.exit(result)
except KeyboardInterrupt:
    sys.exit(130)
