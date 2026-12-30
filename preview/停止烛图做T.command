#!/bin/sh
set -eu
cd "$(dirname "$0")"
export PATH="$PATH:$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin"
pid=$(/usr/sbin/lsof -a -nP -u "$(id -un)" -iTCP@127.0.0.1:8741 -sTCP:LISTEN -Fp | /usr/bin/sed -n 's/^p//p')
case "$pid" in
  '') echo '做 T 服务已停止。'; exit 0;;
  *[!0-9]*) echo '端口状态不明，未停止任何服务。'; exit 1;;
esac
if [ "$(/bin/ps -ww -p "$pid" -o command=)" = "$(command -v node) t-desk.mjs" ] &&
   /usr/sbin/lsof -a -p "$pid" -d cwd -Fn | /usr/bin/grep -Fqx "n$(pwd -P)" &&
   /usr/bin/curl --noproxy '*' -fsS --max-time 2 http://127.0.0.1:8741/t-ready | /usr/bin/grep -Fq '"KLineAtlas-T40"'; then
  if [ "${1:-}" = check ]; then echo '做 T 服务正在运行。'; exit 0; fi
  /bin/kill -TERM "$pid"
  echo '已请求关闭做 T 服务。'
else
  echo '端口 8741 与当前目录不匹配，未停止任何服务。'
  exit 1
fi
