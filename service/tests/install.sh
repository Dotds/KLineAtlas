#!/usr/bin/env bash
# Only run on an empty, dedicated CI PostgreSQL cluster. No production secrets.
set -euo pipefail
: "${ATLAS_DISPOSABLE:?requires ATLAS_DISPOSABLE=1}"
[[ "$ATLAS_DISPOSABLE" == 1 && "$ATLAS_DB_NAME" == atlas_ci_install ]]
python -m atlas_service.cli bootstrap-db
python -m atlas_service.cli migrate
python -m atlas_service.cli migrate | grep -q '无新增'
python -m atlas_service.cli init-site --name 烛图
python -m atlas_service.cli bootstrap-owner --email first@example.test >/dev/null
printf '%s' '{"licenses":[],"calendar":[],"stocks":[]}' > /tmp/catalogue-$$.json
python -m atlas_service.catalogue /tmp/catalogue-$$.json
rm /tmp/catalogue-$$.json
python -m atlas_service.maintenance cleanup
python -m atlas_service.maintenance ledger | grep -Fxq '[]'
unset ATLAS_OWNER_DATABASE_URL ATLAS_ADMIN_DATABASE_URL ATLAS_DB_APP_PASSWORD ATLAS_DB_OWNER_PASSWORD
python -m uvicorn atlas_service.main:app --host 127.0.0.1 --port 18182 --no-access-log &
app=$!
python -m atlas_service.alerts &
worker=$!
trap 'kill "$app" "$worker" 2>/dev/null || true; wait "$app" || true; wait "$worker" || true' EXIT
python - <<'PY'
import time,urllib.request,os,psycopg
with psycopg.connect(os.environ['ATLAS_DATABASE_URL'],autocommit=True) as db:
    db.execute("SELECT set_config('app.role','worker',false), set_config('app.site_id',site_id::text,false) FROM atlas.site_by_slug(%s)",(os.environ['ATLAS_SITE_SLUG'],))
    for i in range(60):
        if db.execute("SELECT 1 FROM atlas.worker_health").fetchone(): break
        time.sleep(.25)
    else: raise RuntimeError("worker did not complete the first batch")
for i in range(60):
    try:
        with urllib.request.urlopen("http://127.0.0.1:18182/healthz",timeout=2) as r:
            assert r.status==200
        break
    except OSError:
        if i==59: raise
        time.sleep(.25)
for path in ["/login", "/desk-assets/engine.js", "/desk-assets/studies.js", "/desk-assets/chart.js", "/desk-assets/desk.js", "/desk-assets/desk.css"]:
    with urllib.request.urlopen("http://127.0.0.1:18182"+path,timeout=2) as response:
        assert response.status==200 and response.read(),path
PY
