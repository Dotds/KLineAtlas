#!/usr/bin/env bash
# Run from a clean checkout, after npm ci --prefix okx --ignore-scripts.
set -euo pipefail
cd "$(dirname "$0")/.."
python3.12 -I preview/build.py preview/dist
python3.12 -I vm/build.py
node --test *.test.mjs preview/*.test.mjs okx/*.test.mjs vm/app/*.test.mjs
python3.12 -m unittest -q
(cd vm/app && python3.12 -B -m unittest -q)
python3.12 -I vm/test-qq.py
python3.12 -I vm/test_queue_admin.py
python3.12 -I vm/check-config.py
node check.mjs
python3.12 probe.py test
python3.12 build.py --check
shasum -a 256 -c SHA256SUMS
python3.12 product/plan.py --check --pack
python3.12 -I preview/pack.py --check
python3.12 -I vm/package-release.py
python3.12 -I - <<'PY'
import hashlib
from zipfile import ZipFile
with ZipFile('vm/KLineAtlas-VM.zip') as package:
    manifest = package.read('SHA256SUMS').decode().splitlines()
    names = {'SHA256SUMS'}
    for row in manifest:
        digest, name = row.split('  ', 1)
        if name in names or hashlib.sha256(package.read(name)).hexdigest() != digest:
            raise ValueError(name)
        names.add(name)
    if set(package.namelist()) != names or len(names) != len(package.namelist()):
        raise ValueError('Unexpected files in VM package')
    print('Verified VM package', len(manifest), 'files')
PY
for file in preview/dist/*.js vm/app/web/*.js; do node --check "$file"; done
if [[ "$(uname -s)" == Darwin ]]; then
  (cd okx/setup; for mode in live demo cancel; do python3.12 -I verify-launch.py "$mode"; done)
fi
if [[ "${1:-}" == --browser ]]; then
  node preview/t-browser.cjs
  node vm/browser.cjs
fi
