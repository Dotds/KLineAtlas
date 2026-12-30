"""Assemble only the runtime and offline tests. Never walk a deployment or home directory."""
import hashlib
import os
from pathlib import Path
import subprocess
import sys
import tempfile
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED

os.umask(0o077)
root = Path(__file__).resolve().parent
dest = root / 'KLineAtlas-VM.zip'
scripts = """README.md seal.py install.sh klineatlas.service check-config.py test-qq.py
browser.cjs queue_admin.py test_queue_admin.py""".split()
app = """atlasctl legacy.mjs legacy.test.mjs mail.py monitor.mjs okx.py service.mjs
state.mjs system.test.mjs test_mail.py test_okx.py""".split()


def write(bundle, name, data):
    entry = ZipInfo(name, date_time=(2026, 1, 1, 0, 0, 0))
    entry.create_system = 3
    entry.external_attr = 0o100644 << 16
    bundle.writestr(entry, data, compress_type=ZIP_DEFLATED, compresslevel=9)


with tempfile.TemporaryDirectory(dir=root) as tmp:
    web = Path(tmp) / 'web'
    subprocess.run([sys.executable, '-I', str(root/'build.py'), str(web)], check=True)
    files = {name:root/name for name in scripts + ['app/' + name for name in app]}
    files.update({'app/web/'+p.name:p for p in sorted(web.iterdir())})
    sums = []
    with ZipFile(Path(tmp)/dest.name, 'x') as bundle:
        for name, path in files.items():
            if path.is_symlink() or path.resolve() != path or not path.is_file():
                raise ValueError('Unexpected package input')
            data = path.read_bytes()
            sums.append(hashlib.sha256(data).hexdigest() + '  ' + name)
            write(bundle, name, data)
        write(bundle, 'SHA256SUMS', ('\n'.join(sums)+'\n').encode())
    with ZipFile(Path(tmp)/dest.name) as bundle:
        if bundle.testzip() is not None:
            raise ValueError('Bad archive')
    os.replace(Path(tmp)/dest.name, dest)
print(len(files), 'files', hashlib.sha256(dest.read_bytes()).hexdigest(), dest.name)
