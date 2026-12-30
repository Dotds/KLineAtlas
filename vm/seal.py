"""Seal one pre-checked OKX profile and the confirmed recipient to the target."""
import base64, json, os, stat, subprocess, sys, tomllib, re
from pathlib import Path
def seal():
    os.umask(0o077)
    recipient=sys.stdin.read().strip()
    if not re.fullmatch(r"[1-9][0-9]{4,11}@qq[.]com",recipient):raise ValueError
    path=Path.home()/".okx"/"config.toml"
    if path.parent.is_symlink():raise ValueError
    with os.fdopen(os.open(path,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK),"rb") as f:
        st=os.fstat(f.fileno())
        if not(stat.S_ISREG(st.st_mode) and st.st_nlink==1 and st.st_uid==os.getuid() and stat.S_IMODE(st.st_mode)==0o600):raise ValueError
        data=tomllib.load(f)['profiles']['readonly']
    if set(data)!={'api_key','secret_key','passphrase','demo'} or data['demo'] is not False:raise ValueError
    if not all(re.fullmatch(r'[!-~]+',data[k]) for k in ('api_key','secret_key','passphrase')):raise ValueError
    packed=json.dumps({'okx':data,'recipient':recipient}).encode()
    wrapped=subprocess.run(['openssl','cms','-encrypt','-binary','-aes-256-gcm','-outform','DER','.work/transport.crt'],
                            input=packed,capture_output=True,check=True)
    with open('.work/payload.b64','xb') as out:out.write(base64.b64encode(wrapped.stdout))
try:seal()
except Exception:sys.exit("无法封装，未显示配置内容")
