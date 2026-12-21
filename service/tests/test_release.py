"""受控验收。恢复测试只针对本轮随机新建的空数据库。"""

import time, os, subprocess, uuid, asyncio, shutil
import psycopg
from psycopg import sql
from psycopg.conninfo import make_conninfo, conninfo_to_dict
import pytest
from .conftest import ADMIN_URL
from .test_browser import sign_in, playwright_api
from .test_authz import org, grant, allow
from .org import write, ALL_ACTIONS
from .test_watchlists import edit, read, A
from .helpers import login, begin_flow, complete_flow
from atlas_service import maintenance
from atlas_service.alerts import advance


def test_pg_backup_isolated_recovery(org, database, tmp_path):
    c = org.alice
    edit(c, {"name": "待删除"}, "")
    edit(org.dave, {"name": "保留"}, "")
    grant(org, org.dave_id, [allow([A], ALL_ACTIONS)])
    assert (
        write(
            org.dave,
            "POST",
            "/api/v1/me/alerts",
            dict(
                instrument=A,
                mode="up_price",
                frame="1m",
                repeat=True,
                price="10",
                quiet=[22, 7],
                cooldown=15,
                zone="Asia/Shanghai",
            ),
        ).status_code
        == 200
    )
    name = "atlas_restore_" + uuid.uuid4().hex[:12]
    backup = tmp_path / "copy.pg"
    args = conninfo_to_dict(database["owner_url"])
    env = {
        **os.environ,
        **{
            "PG" + k.upper(): v
            for k, v in args.items()
            if k in ("password", "host", "user", "port", "sslmode")
        },
    }
    subprocess.run(
        ["pg_dump", "-Fc", "-d", database["name"], "-f", str(backup)],
        env=env,
        check=True,
    )
    assert (
        write(c, "POST", "/api/v1/me/privacy", {"action": "erase"}).status_code == 200
    )
    org.service.execute(
        """UPDATE atlas.private_objects SET payload='{"until":1}' WHERE kind='erase'"""
    )
    with psycopg.connect(database["owner_url"]) as conn:
        maintenance.cleanup(conn)
        ledger = conn.execute(
            "SELECT site_id,owner_id FROM atlas.deletion_ledger"
        ).fetchall()
    assert len(ledger) == 1
    with psycopg.connect(ADMIN_URL, autocommit=True) as root:
        root.execute(
            sql.SQL("CREATE DATABASE {} OWNER atlas_owner").format(sql.Identifier(name))
        )
        try:
            subprocess.run(
                ["pg_restore", "--exit-on-error", "-d", name, str(backup)],
                env=env,
                check=True,
            )
            with psycopg.connect(
                make_conninfo(database["owner_url"], dbname=name)
            ) as conn:
                assert (
                    conn.execute(
                        "SELECT count(*) FROM atlas.private_objects WHERE kind='watch'"
                    ).fetchone()[0]
                    == 2
                )
                maintenance.restore(conn, ledger)
                assert (
                    conn.execute(
                        "SELECT count(*) FROM atlas.private_objects WHERE kind='watch'"
                    ).fetchone()[0]
                    == 1
                )
                assert not conn.execute(
                    "SELECT 1 FROM atlas.private_objects WHERE owner_id=%s",
                    (ledger[0][1],),
                ).fetchone()
                assert not conn.execute(
                    "SELECT 1 FROM atlas.sessions WHERE revoked_at IS NULL"
                ).fetchone()
                assert not conn.execute(
                    "SELECT 1 FROM atlas.alert_jobs('test-site')"
                ).fetchone()
                assert not conn.execute(
                    "SELECT 1 FROM atlas.site_licenses WHERE audience='site'"
                ).fetchone()
                assert not conn.execute(
                    "SELECT 1 FROM pg_constraint WHERE connamespace='atlas'::regnamespace AND NOT convalidated"
                ).fetchone()
        finally:
            root.execute(sql.SQL("DROP DATABASE {}").format(sql.Identifier(name)))


def test_restart_no_replayed_alerts():
    for _ in range(1000):
        r = {
            "mode": "up_price",
            "price": "100",
            "repeat": True,
            "cooldown": 15,
            "_state": {},
        }
        assert [
            advance(r, {"price": x, "t": i}, 1700000000000 + i)
            for i, x in enumerate([99, 100, 100, 101])
        ] == [False, True, False, False]
        r["_state"].pop("boot")
        assert not advance(r, {"price": 101, "t": 11}, 1700000000020)


def test_export_expires_and_old_auth_invalid(org, stub):
    c = org.alice
    url = write(c, "POST", "/api/v1/me/privacy", {"action": "export"}).json()["url"]
    org.service.execute(
        """UPDATE atlas.private_objects SET payload='{"until":1}' WHERE kind='export'"""
    )
    assert c.get(url).status_code == 404
    stub.identities["alice"].overrides = {"auth_time": int(time.time()) - 800}
    assert complete_flow(c, begin_flow(c, step_up="1")).status_code == 401


@pytest.mark.browser
@pytest.mark.anyio
async def test_switch_30_and_10_page_restorations(org, stub):
    edit(org.alice, {"name": "林安私有"}, "")
    async with playwright_api.async_playwright() as pw:
        browser = await pw.chromium.launch(args=["--no-sandbox"])
        context = await browser.new_context()
        try:
            for i in range(30):
                p = await sign_in(
                    context, org.service, stub, "alice" if i % 2 == 0 else "dave"
                )
                await p.goto(org.service.base_url + "/desk")
                await p.wait_for_selector(
                    "#group option:nth-child(2)", state="attached"
                )
                assert ("林安私有" in await p.content()) == (i % 2 == 0)
                if i % 3 == 0:
                    await p.evaluate(
                        """() => { window.dispatchEvent(new PageTransitionEvent('pagehide',{persisted:true})); }"""
                    )
                    assert await p.evaluate("document.body.hidden")
                    await p.evaluate(
                        "() => window.dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true}))"
                    )
                    await p.wait_for_url(org.service.base_url + "/")
                await p.goto(org.service.base_url + "/")
                await p.click('form[data-logout="current"] button')
                await p.wait_for_url(lambda u: "logged_out=1" in u)
                assert "林安私有" not in await p.content()
                await p.close()
        finally:
            await browser.close()


def test_long_interval_heartbeats_keep_structure_armed():
    rule = {"mode": "up", "repeat": True, "cooldown": 1, "_state": {}}
    for i in range(300):
        assert not advance(rule, {"t": 1, "match": True}, 3000 * i)
    assert advance(rule, {"t": 900001, "match": True}, 900000)
    assert not advance(rule, {"t": 900001, "match": True}, 903000)
    assert not advance(rule, {"t": 1800001, "match": True}, 1800000)
