#!/bin/zsh -f
set -eu
setopt PIPE_FAIL
umask 077
ulimit -c 0
cd -- "${0:A:h}"
cli="$PWD/../node_modules/@okx_ai/okx-trade-cli/dist/index.js"
export PATH="$PATH:$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin"
py=$(command -v python3.12)
node=$(command -v node)
cfg="$HOME/.okx/config.toml"
if [[ -e "$cfg" || -L "$cfg" || -L "$HOME/.okx" ]]; then
  print '检测到已有配置或链接，已停止，没有覆盖。'
  exit 1
fi
[[ -r "$cli" && -x "$py" && -x "$node" && -t 0 ]] || exit 2
print 'OKX  |  本机配置  ·  只用于查询实盘持仓'
print '请使用仅勾选「读取」的 API Key。请勿授予交易或提币权限。'
print '逐项输入，每项按回车。所有输入均隐藏。可按 Ctrl+C 取消。'
print '密钥将写入本机 ~/.okx/config.toml，请勿分享此文件。'
old=$(/bin/stty -g)
trap '/bin/stty "$old"' EXIT
trap 'exit 130' INT TERM HUP
/bin/stty -echo
# Only the stock OKX CLI reads the terminal. Display fixed prompts only, even
# on a save error, when this CLI version would otherwise print the full TOML.
if "$py" -I -u prompts.py "$cli"; then
  "$py" -I verify.py
else
  print '\n向导未完成，请勿发送任何密钥或配置文件。'
  exit 1
fi
