"""A deterministic close transition against the real DB, JS evaluator and worker."""

import asyncio
import math

from atlas_service import alerts
from atlas_service.db import create_pool
from .test_authz import grant, allow, org
from .org import write, ALL_ACTIONS

ROOT = "/api/v1/me/"
PATH = ROOT + "alerts"
BTC = "i_binance_BTCUSDT"
E = 1728000000000
BASE = dict(
    instrument=BTC,
    mode="confluence",
    side="h",
    change="loss",
    frame="15m",
    repeat=False,
    cooldown=1,
    zone="UTC",
    quiet=[23, 7],
)


def permit(org):
    grant(
        org,
        org.alice_id,
        [dict(allow(["ALL"], ALL_ACTIONS), provider="binance", market="perp")],
    )


def fixture(frame, before):
    step = {"15m": 900000, "1h": 3600000, "4h": 14400000}[frame]
    end = before // step * step
    rows = []
    for i in range(210 + (end - E) // step):
        t = E - (210 - i) * step
        v = 100 + math.sin(i * 0.3) * 2 if i < 210 else 112
        rows.append(
            dict(t=t, end=t + step, o=v, h=v + 1, l=v - 1, c=v, v=10, closed=True)
        )
    return dict(quality="ok", bars=rows)


def test_subscription_permissions_and_input(org):
    c = org.alice
    assert write(c, "POST", PATH, BASE).status_code == 403
    permit(org)
    for patch in (
        {"frame": "4h"},
        {"side": "x"},
        {"change": "up"},
        {"price": "21"},
        {"side": []},
        {"mode": "up"},
    ):
        assert write(c, "POST", PATH, {**BASE, **patch}).status_code == 422
    assert write(c, "POST", PATH, BASE).status_code == 200
    assert not org.dave.get(PATH).json()["rules"]


def test_confluence_sampler_delivery_gap_and_revocation(org, monkeypatch):
    permit(org)
    c = org.alice
    key = write(c, "POST", PATH, BASE).json()["id"]
    write(c, "POST", PATH, {**BASE, "side": "l", "repeat": True})
    clock = E + 10000
    monkeypatch.setattr(alerts, "now", lambda: clock)
    calls = []
    missing = False

    async def data(row, action, frame, before):
        calls.append((frame, before))
        out = fixture(frame, before)
        if missing and frame == "4h":
            out["quality"] = "gap"
        return out

    org.market.read = data

    def inbox():
        return c.get(ROOT + "inbox").json()["messages"]

    def state():
        return next(r for r in c.get(PATH).json()["rules"] if r["id"] == key)

    async def run():
        nonlocal clock, missing
        pool = create_pool(org.service.app_url)
        await pool.open()

        async def poll():
            await alerts.tick(pool, org.market, "test-site")

        try:
            await poll()
            assert len(calls) == 3 and not inbox()
            assert state()["check"] == {"end": E, "pending": False}
            assert "_state" not in state()
            await poll()
            assert len(calls) == 3
            clock += alerts.SPAN
            missing = True
            await poll()
            assert state()["check"] == {"end": E, "pending": True}
            assert not inbox()
            missing = False
            await poll()
            assert len(calls) == 6
            clock += 61000
            await poll()
            await poll()
            assert len(calls) == 9
        finally:
            await pool.close()

    asyncio.run(run())
    msgs = inbox()
    assert len(msgs) == 1
    versions = msgs[0]["sample"]["sources"]
    for frame in ("15m", "1h", "4h"):
        assert len(versions["before"][frame]["hash"]) == 64
        assert versions["before"][frame]["count"] == 210
        assert (versions["before"][frame] == versions["after"][frame]) == (
            frame != "15m"
        )
    m = msgs[0]
    assert m["quiet"] and not m["read"] and m["rule"] == key
    assert m["sample"]["from"] == E and m["sample"]["t"] == E + alerts.SPAN
    for z in m["sample"]["changes"]:
        assert z["side"] == "h" and z["kind"] == "loss"
        assert len(z["before"]) == 3 and len(z["after"]) == 2
        assert len(z["after"][0]["touches"]) == 2
    assert not state()["enabled"]
    assert not org.dave.get(ROOT + "inbox").json()["messages"]
    grant(org, org.alice_id, [])
    assert not inbox() and "check" not in state()


def test_confluence_restart_rebuilds_baseline(org, monkeypatch):
    permit(org)
    c = org.alice
    write(c, "POST", PATH, BASE)
    clock = E + 10000
    monkeypatch.setattr(alerts, "now", lambda: clock)

    async def data(r, action, frame, before):
        return fixture(frame, before)

    org.market.read = data

    async def run():
        nonlocal clock
        pool = create_pool(org.service.app_url)
        await pool.open()
        try:
            await alerts.tick(pool, org.market, "test-site")
            clock += alerts.SPAN
            monkeypatch.setattr(alerts, "BOOT", "another worker")
            await alerts.tick(pool, org.market, "test-site")
        finally:
            await pool.close()

    asyncio.run(run())
    assert not c.get(ROOT + "inbox").json()["messages"]
    assert c.get(PATH).json()["rules"][0]["check"]["end"] == E + alerts.SPAN
