"""Exercise the deployment envelope and recipient guard with disposable test data only."""
import base64, json, os, subprocess, tempfile, stat, re, sys
from pathlib import Path
here=Path(__file__).resolve().parent
os.umask(0o077)
with tempfile.TemporaryDirectory(dir=here) as d:
    home=Path(d).resolve()
    cfg=home/".config/klineatlas"
    cfg.mkdir(parents=True)
    (home/'.okx').mkdir()
    (home/'.work').mkdir()
    (home/'.okx/config.toml').write_text('[profiles.readonly]\napi_key="fake"\nsecret_key="private-test"\npassphrase="fake"\ndemo=false\n')
    env={'PATH':os.environ['PATH'],'HOME':str(home),'ATLAS_CONFIG_DIR':str(cfg),'ATLAS_PIN':str(cfg/'recipient')}
    def run(*args,msg=b'',expected=0):
        p=subprocess.run(args,cwd=home,input=msg,capture_output=True,env=env)
        if p.returncode!=expected:raise AssertionError((args[0:2],p.returncode))
        return p.stdout
    run('openssl','req','-x509','-newkey','rsa:3072','-nodes','-subj','/CN=disposable','-keyout','transport.key','-out','.work/transport.crt','-days','1')
    dest='1000012345@qq.com'
    run('python3.12','-I',str(here/'seal.py'),msg=dest.encode())
    sealed=base64.b64decode((home/'.work/payload.b64').read_bytes())
    def decrypt(data,expected=0):
        return run('openssl','cms','-decrypt','-binary','-inform','DER','-recip','.work/transport.crt','-inkey','transport.key',msg=data,expected=expected)
    value=json.loads(decrypt(sealed))
    assert value['recipient']==dest and value['okx']['secret_key']=='private-test'
    decrypt(sealed[:-1]+bytes([sealed[-1]^1]),expected=4)
    # Load only the pure envelope helpers from the installer. Never invoke an installation.
    installer=(here/'install.sh').read_text()
    run('sh','-n',str(here/'install.sh'))
    helpers=installer.split('# BEGIN ENVELOPE CHECK\n',1)[1].split('# END ENVELOPE CHECK',1)[0]
    assert 'useradd' not in helpers
    namespace=dict(globals())
    exec(compile(helpers,'install.sh:preflight','exec'),namespace)
    check,cleanup=namespace['preflight'],namespace['cleanup']
    stage=home/'.atlas-stage.Abc12345'
    stage.mkdir(mode=0o700)
    key,cert,payload=[stage/item for item in ('transport.key','transport.crt','payload.b64')]
    def rejected(path=stage):
        before={p.name:p.lstat() for p in path.iterdir()}
        try:check(path,home)
        except SystemExit as e:
            assert e.code and 'private-test' not in str(e.code)
        else:raise AssertionError('unsafe envelope accepted')
        assert before=={p.name:p.lstat() for p in path.iterdir()}
    rejected()
    key.write_bytes((home/'transport.key').read_bytes())
    rejected()
    cert.write_bytes((home/'.work/transport.crt').read_bytes())
    cert.chmod(0o644)
    rejected()
    payload.write_bytes(base64.b64encode(sealed))
    rejected(home)
    stage.chmod(0o755)
    rejected()
    stage.chmod(0o700)
    for path in (key,cert,payload):
        path.chmod(0o666)
        rejected()
        path.chmod(0o600)
        saved=stage/'saved'
        path.rename(saved)
        path.symlink_to(saved)
        rejected()
        path.unlink()
        os.link(saved,path)
        rejected()
        path.unlink()
        saved.rename(path)
    payload.write_bytes(base64.b64encode(sealed[:-1]+bytes([sealed[-1]^1])))
    rejected()
    for malformed in [dict(value,recipient='not-a-mailbox'),
                      dict(value,okx=dict(value['okx'],demo=True)),
                      dict(value,okx=dict(value['okx'],api_key='')),
                      dict(value,okx={'secret_key':'fake'})]:
        packed=run('openssl','cms','-encrypt','-binary','-aes-256-gcm','-outform','DER',
                   str(cert),msg=json.dumps(malformed).encode())
        payload.write_bytes(base64.b64encode(packed))
        rejected()
    payload.write_bytes(base64.b64encode(sealed))
    valid,originals=check(stage,home)
    assert valid==value
    key.rename(stage/'preserved')
    key.write_bytes(b'not a deployment key')
    try:cleanup(stage,originals)
    except SystemExit:pass
    else:raise AssertionError('cleanup removed another file')
    assert key.read_bytes()==b'not a deployment key' and payload.exists()
    key.unlink()
    (stage/'preserved').rename(key)
    _,originals=check(stage,home)
    cleanup(stage,originals)
    assert cert.exists() and not key.exists() and not payload.exists()
    print('PASS installer envelope guards, staged cleanup and no deletion on invalid materials')
    (cfg/'recipient').write_text(dest+'\n')
    (cfg/'okx.json').write_text(json.dumps(value['okx']))
    assert json.loads(run('python3.12','-I',str(here/'app/okx.py'),'--check'))=={'ok':True}
    smtp=dict(host='example.invalid',port=465,mode='ssl',sender='from@example.invalid',recipient=dest,user='test',password='fake')
    for wrong in (False,True):
        if wrong:smtp['recipient']='other@example.invalid'
        (cfg/'mail.json').write_text(json.dumps(smtp))
        r=json.loads(run('python3.12','-I',str(here/'app/mail.py'),'--check',expected=int(wrong)))
        assert r['ok']!=wrong
    print('PASS disposable encryption, tamper rejection, configuration checks, recipient pin')
