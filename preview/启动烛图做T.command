#!/bin/sh
set -eu
umask 077
ulimit -c 0
cd "$(dirname "$0")"
export PATH="$PATH:$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin"
url=http://127.0.0.1:8741/t.html
if /usr/bin/curl --noproxy '*' -fsS --max-time 1 http://127.0.0.1:8741/t-ready 2>/dev/null | /usr/bin/grep -Fq '"KLineAtlas-T40"'; then
  if [ "${1:-}" != server ]; then /usr/bin/open "$url"; fi
  exit 0
fi
python3.12 -I build.py dist
if [ "${1:-}" != server ]; then
  echo "请保留此窗口。按 Ctrl+C 停止本机服务。"
  (sleep 1; if /usr/bin/curl --noproxy '*' -fsS --max-time 2 http://127.0.0.1:8741/t-ready | /usr/bin/grep -Fq '"KLineAtlas-T40"'; then /usr/bin/open "$url"; fi) &
fi
exec /usr/bin/env -i HOME="$HOME" PATH="$PATH" "$(command -v node)" t-desk.mjs
