#!/bin/sh
# CentOS 9, fresh deployment only. Never clean up files in the caller's directory.
set -eu
umask 077
PATH=/usr/sbin:/usr/bin:/sbin:/bin
export PATH
unset CDPATH NODE_OPTIONS NODE_PATH OPENSSL_CONF OPENSSL_MODULES
if [ "$(id -u)" != 0 ] || [ "$(uname -s)" != Linux ]; then
  echo "仅支持在 Linux 虚拟机上以 root 身份首次安装。" >&2
  exit 1
fi
cd -P "$(dirname "$0")"
/usr/bin/python3 -I -c 'import sys;sys.exit(0 if sys.version_info>=(3,9) else "需要 Python 3.9 或更高版本")'
/usr/bin/node -e 'process.exit(Number(process.versions.node.split(".")[0])>=18?0:1)'
data=/opt/klineatlas
base=/var/lib/klineatlas
cfg=$base/.config/klineatlas
ctl=/usr/local/bin/atlasctl
unit=/etc/systemd/system/klineatlas.service
for path in "$data" "$base" "$ctl" "$unit" "/root/.local/bin/atlasctl"; do
  if [ -e "$path" ] || [ -L "$path" ]; then echo "检测到已有安装，停止操作。" >&2; exit 1; fi
done
if getent passwd klineatlas >/dev/null || getent group klineatlas >/dev/null; then
  echo "系统用户或组 klineatlas 已存在，停止操作。" >&2
  exit 1
fi
/usr/bin/python3 -I - "$base" <<'PY'
import base64, json, os, pwd, re, secrets, stat, subprocess, sys
from pathlib import Path

# BEGIN ENVELOPE CHECK
def unique(pairs):
    obj = dict(pairs)
    if len(obj) != len(pairs):
        raise ValueError
    return obj

def preflight(stage, parent):
    if stage.parent != parent or not re.fullmatch(r'\.atlas-stage\.[A-Za-z0-9]{8}', stage.name):
        sys.exit("请先在虚拟机上用 mktemp -d /root/.atlas-stage.XXXXXXXX 创建专用安装目录并解包。")
    folder = stage.lstat()
    if not stat.S_ISDIR(folder.st_mode) or folder.st_uid != os.geteuid() or stat.S_IMODE(folder.st_mode) != 0o700:
        sys.exit("暂存目录须由安装用户独占，权限为 0700。")
    originals = {}
    for name in ('transport.key', 'transport.crt', 'payload.b64'):
        path = stage / name
        try:
            info = path.lstat()
        except FileNotFoundError:
            sys.exit(f"缺少 {name}，请在虚拟机生成一次性证书及私钥，并上传由该证书封装的密文。")
        modes = (0o400, 0o600, 0o444, 0o644) if name == 'transport.crt' else (0o400, 0o600)
        if (not stat.S_ISREG(info.st_mode) or info.st_nlink != 1 or info.st_uid != os.geteuid()
                or stat.S_IMODE(info.st_mode) not in modes or not 0 < info.st_size <= 65536):
            sys.exit(f"{name} 不是有效的独占普通文件。请核对所有者、内容、链接及权限，建议 0600。")
        originals[name] = info
    try:
        raw = base64.b64decode((stage/'payload.b64').read_bytes().strip(), validate=True)
        msg = subprocess.run(['openssl', 'cms', '-decrypt', '-binary', '-inform', 'DER',
                              '-recip', str(stage/'transport.crt'), '-inkey', str(stage/'transport.key'),
                              '-passin', 'pass:'], input=raw, capture_output=True, check=True, timeout=15)
        value = json.loads(msg.stdout, object_pairs_hook=unique)
        if not isinstance(value, dict) or set(value) != {'okx', 'recipient'}:
            raise ValueError
        if not re.fullmatch(r'[1-9][0-9]{4,11}@qq[.]com', value['recipient']):
            raise ValueError
        config = value['okx']
        if (not isinstance(config, dict) or set(config) != {'api_key','secret_key','passphrase','demo'}
                or config['demo'] is not False or len(json.dumps(config)) + 1 > 16384
                or not all(re.fullmatch(r'[!-~]+',config[k]) for k in ('api_key','secret_key','passphrase'))):
            raise ValueError
    except (OSError, ValueError, TypeError, RecursionError, subprocess.SubprocessError):
        sys.exit("密文解密或字段验证失败。请核对证书、私钥、QQ 收件地址及只读实盘配置，并重新封装。")
    return value, originals

def cleanup(stage, originals):
    for name in ('transport.key', 'payload.b64'):
        path = stage / name
        info = path.lstat()
        before = originals[name]
        if not os.path.samestat(info, before) or info.st_ctime_ns != before.st_ctime_ns:
            sys.exit("暂存文件已变更，已停止清理，请手动核对。")
        path.unlink()
# END ENVELOPE CHECK

stage = Path.cwd()
value, originals = preflight(stage, Path('/root'))
base = Path(sys.argv[1])
cfg = base / '.config/klineatlas'
subprocess.run(['/usr/sbin/useradd', '--system', '--user-group', '--no-create-home',
                '--home-dir', str(base), '--shell', '/sbin/nologin', 'klineatlas'], check=True)
account = pwd.getpwnam('klineatlas')
for directory in (base, base/'.config', cfg):
    directory.mkdir(mode=0o700)
    os.chown(directory, account.pw_uid, account.pw_gid)
for name, text in (('access.key', secrets.token_hex(32)), ('okx.json', json.dumps(value['okx'])),
                   ('recipient', value['recipient'])):
    with (cfg/name).open("x") as f:
        f.write(text+"\n")
        os.fchown(f.fileno(), account.pw_uid, account.pw_gid)
cleanup(stage, originals)
PY
install -d -m 0750 -o root -g klineatlas "$data" "$data/web"
install -m 0640 -g klineatlas app/*.mjs app/*.py app/atlasctl "$data/"
install -m 0640 -g klineatlas app/web/* "$data/web/"
/usr/sbin/runuser -u klineatlas -- /usr/bin/env -i HOME="$base" ATLAS_CONFIG_DIR="$cfg" \
  PATH=/usr/bin:/bin LANG=C.UTF-8 /usr/bin/python3 -I "$data/okx.py" --check
cat > "$ctl" <<'SCRIPT'
#!/bin/sh
exec /usr/sbin/runuser -u klineatlas -- /usr/bin/env -i HOME=/var/lib/klineatlas \
  ATLAS_CONFIG_DIR=/var/lib/klineatlas/.config/klineatlas PATH=/usr/bin:/bin LANG=C.UTF-8 \
  /usr/bin/python3 -I /opt/klineatlas/atlasctl "$@"
SCRIPT
chmod 700 "$ctl"
mkdir -p /root/.local/bin
ln -s "$ctl" /root/.local/bin/atlasctl
install -m 0644 klineatlas.service "$unit"
systemctl daemon-reload
systemctl enable --now klineatlas.service
