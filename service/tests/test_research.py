import asyncio
import math
import time
import pytest
from atlas_service import alerts, maintenance
from atlas_service.db import create_pool
from atlas_service.research import reconcile
from .test_authz import grant, allow, org
from .org import write, ALL_ACTIONS
from .helpers import login
from .test_watchlists import edit, read, A

P = "/api/v1/me/"


def setup(org):
    grant(org, org.alice_id, [allow([A], ALL_ACTIONS)])
    now = int(time.time() * 1000)
    rows = [
        dict(
            t=now - (210 - i) * 60000,
            end=now - (209 - i) * 60000,
            o=10,
            h=11 + math.sin(i),
            l=9,
            c=10,
            v=i,
            closed=True,
        )
        for i in range(210)
    ]

    async def provider(r, action, frame, before):
        return {"bars": rows, "quality": "ok"}

    org.market.read = provider
    return rows


def test_personal_tools_and_replay(org):
    rows = setup(org)
    c = org.alice
    url = P + "settings/drawing?instrument_id=" + A + "&frame=1m"
    value = {"shapes": [dict(points=[[rows[0]["t"], 9]], type="line", locked=True)]}
    assert write(c, "PUT", url, {"value": value}, 0).status_code == 200
    assert write(c, "PUT", url, {"value": value}, 0).status_code == 412
    assert org.dave.get(url).status_code == 403
    req = dict(instrument=A, frame="1m", cutoff=rows[65]["end"])
    response = write(c, "POST", P + "replay", req).json()
    assert len(response["bars"]) == 66
    rows[70]["c"] = 999
    assert write(c, "POST", P + "replay", req).json() == response
    rows[0]["c"] = 9
    assert (
        write(
            c, "POST", P + "replay", {**req, "digest": response["digest"]}
        ).status_code
        == 409
    )
    body = dict(
        instrument=A,
        frame="1m",
        cursor=req["cutoff"],
        tag="研究",
        digest=response["digest"],
        observation="初稿",
        against="跌破",
    )
    note = write(c, "POST", P + "journal", body).json()
    assert (
        write(
            c, "POST", P + "journal", {"id": note["id"], "text": "追加"}, 1
        ).status_code
        == 200
    )
    assert org.owner.get(P + "journal").json()["entries"] == []
    assert (
        write(org.dave, "DELETE", P + "journal", {"id": note["id"]}, 2).status_code
        == 404
    )
    grant(org, org.alice_id, [])
    item = c.get(P + "journal").json()["entries"][0]
    assert (
        not item["available"]
        and item["observation"] == "初稿"
        and item["updates"][0]["text"] == "追加"
    )
    assert write(c, "DELETE", P + "journal", {"id": note["id"]}, 2).status_code == 200
    assert not c.get(P + "journal").json()["entries"]


def test_revision_and_scan(org):
    c = org.alice
    rows = setup(org)
    url = P + "events?instrument_id=" + A + "&frame=1m"
    h = write(c, "POST", url, {}).json()
    assert "history" in h and h == write(c, "POST", url, {}).json()
    state = []
    e = dict(i=155, t=rows[155]["t"], a=2, b=12, origin=None, kind="up")
    assert reconcile(state, rows, [e]) and not reconcile(state, rows, [e])
    assert reconcile(state, rows, []) and state[-1]["status"] == "撤回"
    g = read(c)["groups"][0]["id"]
    edit(c, {"op": "add", "list_ids": [g], "instrument_ids": [A]})
    filt = dict(group=g, events=["up"], volume=True, recent=3, frame="1m")
    run = write(c, "POST", P + "scans", filt).json()
    assert run["items"] == [A]
    token = P + "scans/evaluate?id=" + run["id"] + "&instrument=" + A
    assert org.dave.get(token).status_code == 409
    assert write(c, "POST", P + "scans/cancel", {"id": run["id"]}).status_code == 200
    assert c.get(token).status_code == 409


def test_worker_and_inbox(org):
    grant(
        org,
        org.alice_id,
        [dict(allow(["ALL"], ALL_ACTIONS), provider="binance", market="perp")],
    )
    c = org.alice
    rule = dict(
        instrument="i_binance_BTCUSDT",
        mode="up_price",
        price="100",
        frame="1m",
        repeat=True,
        cooldown=15,
        zone="Asia/Shanghai",
        quiet=[22, 7],
    )
    assert (
        write(c, "POST", P + "alerts", {**rule, "price": "100.01"}).status_code == 422
    )
    key = write(c, "POST", P + "alerts", rule).json()["id"]
    prices = iter([99, 100, 100, 101])

    async def read(*args):
        return {
            "t": time.time_ns() // 1000000,
            "price": next(prices),
            "quality": "snapshot",
            "basis": "last",
            "clock": "trade",
        }

    org.market.read = read

    async def run():
        pool = create_pool(org.service.app_url)
        await pool.open()
        try:
            for _ in range(4):
                await alerts.tick(pool, org.market, "test-site")
        finally:
            await pool.close()

    asyncio.run(run())
    assert org.owner.get("/api/v1/admin/status").json()["worker"]["recent"]
    org.service.execute(
        "UPDATE atlas.worker_health SET completed_at=now()-interval '2 minutes'"
    )
    assert not org.owner.get("/api/v1/admin/status").json()["worker"]["recent"]
    inbox = c.get(P + "inbox").json()["messages"]
    assert len(inbox) == 1 and inbox[0]["rule"] == key
    assert not org.dave.get(P + "inbox").json()["messages"]
    grant(org, org.alice_id, [])
    assert not c.get(P + "inbox").json()["messages"]
    assert not c.get(P + "alerts").json()["rules"][0]["enabled"]


def test_export_and_withdraw(org, stub):
    c = org.alice
    edit(c, {"name": "私人分组"}, "")
    url = write(c, "POST", P + "privacy", {"action": "export"}).json()["url"]
    assert "私人分组" in c.get(url).text and org.dave.get(url).status_code == 404
    assert write(c, "POST", P + "privacy", {"action": "erase"}).status_code == 200
    assert c.get("/api/v1/me").status_code == 401
    login(c, stub, "alice")
    assert c.get(P + "watchlists").status_code == 403
    assert write(c, "POST", P + "withdraw", {"action": "withdraw"}).status_code == 200
    login(c, stub, "alice")
    assert read(c)["groups"][1]["name"] == "私人分组"
    assert write(c, "POST", P + "privacy", {"action": "erase"}).status_code == 200
    org.service.execute(
        """UPDATE atlas.private_objects SET payload='{"until":1}' WHERE kind='erase'"""
    )
    import psycopg

    with psycopg.connect(org.service.owner_url) as conn:
        maintenance.cleanup(conn)
    assert org.service.scalar("SELECT count(*) FROM atlas.private_objects") == 0
    assert login(c, stub, "alice").status_code == 403


def test_breakout_alert_retains_private_confirmation_evidence(org):
    grant(
        org,
        org.alice_id,
        [dict(allow(["ALL"], ALL_ACTIONS), provider="binance", market="perp")],
    )
    rule = dict(
        instrument="i_binance_BTCUSDT",
        mode="up",
        frame="1m",
        repeat=False,
        cooldown=10,
        zone="Asia/Shanghai",
        quiet=[22, 7],
    )
    c = org.alice
    key = write(c, "POST", P + "alerts", rule).json()["id"]
    end = (int(time.time()) // 60) * 60000
    rows = []
    for i in range(172):
        t = end - (172 - i) * 60000
        price = 100 + math.sin(i * 0.3) * 2 if i < 171 else 108
        rows.append(
            dict(
                t=t,
                end=t + 60000,
                closed=True,
                o=price,
                h=price + 1,
                l=price - 1,
                c=price,
                v=10,
            )
        )
    samples = iter([rows[:-1], rows])

    async def candles(*args):
        return {"bars": next(samples), "quality": "ok"}

    org.market.read = candles

    async def run():
        pool = create_pool(org.service.app_url)
        await pool.open()
        try:
            for _ in range(2):
                await alerts.tick(pool, org.market, "test-site")
        finally:
            await pool.close()

    asyncio.run(run())
    msg = c.get(P + "inbox").json()["messages"][0]
    assert msg["rule"] == key
    proof = msg["sample"]["signals"][0]
    assert proof["kind"] == "up" and proof["confirmed"] == end
    assert proof["low"] < proof["high"] < proof["c"]
    assert proof["a"] < proof["b"] < proof["t"] and proof["ratio"] == 1
    assert not org.dave.get(P + "inbox").json()["messages"]
    grant(org, org.alice_id, [])
    assert not c.get(P + "inbox").json()["messages"]
