"""ISO-01 新用户为空 · ISO-04 连接池复用下仍按站点与本人隔离。"""
import anyio
import psycopg
import pytest

from atlas_service.db import create_pool, transaction

from .helpers import csrf_of, login

ALICE = "lin.an@example.test"
BOB = "gu.ning@example.test"


def test_new_members_start_empty(service, stub):
    """ISO-01：两位新成员各自为空，私人统计只含本人。"""
    alice = service.client()
    bob = service.client()
    assert login(alice, stub, "alice", invite=service.invite(ALICE)).status_code == 200
    assert login(bob, stub, "bob", invite=service.invite(BOB)).status_code == 200
    for client, name in ((alice, "林安"), (bob, "顾宁")):
        assert client.get("/api/v1/me/preferences").json() == {"revision": 0, "reverse_colors": False}
        sessions = client.get("/api/v1/me/sessions").json()["sessions"]
        assert len(sessions) == 1 and sessions[0]["current"]
        assert client.get("/api/v1/me").json()["user"]["display_name"] == name


def test_preferences_are_per_member(service, stub):
    alice = service.client()
    bob = service.client()
    login(alice, stub, "alice", invite=service.invite(ALICE))
    login(bob, stub, "bob", invite=service.invite(BOB))
    saved = alice.patch("/api/v1/me/preferences", json={"reverse_colors": True},
                        headers={"X-CSRF-Token": csrf_of(alice), "If-Match": '"0"'})
    assert saved.status_code == 200
    assert bob.get("/api/v1/me/preferences").json() == {"revision": 0, "reverse_colors": False}


def test_pool_reuse_keeps_context_isolated(database, service, stub):
    """ISO-04：同显示名的两人共用一条连接，缺少上下文时读不到私人行且写入被拒。"""
    login(service.client(), stub, "alice", invite=service.invite(ALICE))
    login(service.client(), stub, "bob", invite=service.invite(BOB))
    site = database["site_id"]
    alice = service.scalar("SELECT id FROM atlas.users WHERE email = %s", (ALICE,))
    bob = service.scalar("SELECT id FROM atlas.users WHERE email = %s", (BOB,))
    service.execute("UPDATE atlas.users SET display_name = '同名'")

    async def scenario():
        pool = create_pool(database["app_url"], max_size=1)
        await pool.open()
        try:
            async with transaction(pool, site_id=site, user_id=alice) as conn:
                await conn.execute(
                    "INSERT INTO atlas.preferences (site_id, owner_id, id, reverse_colors)"
                    " VALUES (%s, %s, 'main', true)", (site, alice))
                rows = await (await conn.execute("SELECT reverse_colors FROM atlas.preferences")).fetchall()
                assert rows == [{"reverse_colors": True}]
            async with transaction(pool, site_id=site, user_id=bob) as conn:
                rows = await (await conn.execute("SELECT reverse_colors FROM atlas.preferences")).fetchall()
                assert rows == []
            async with transaction(pool) as conn:
                rows = await (await conn.execute("SELECT reverse_colors FROM atlas.preferences")).fetchall()
                assert rows == []
                with pytest.raises(psycopg.errors.InsufficientPrivilege):
                    await conn.execute(
                        "INSERT INTO atlas.preferences (site_id, owner_id, id, reverse_colors)"
                        " VALUES (%s, %s, 'main', false)", (site, bob))
            async with transaction(pool, site_id=site, user_id=alice) as conn:
                rows = await (await conn.execute("SELECT reverse_colors FROM atlas.preferences")).fetchall()
                assert rows == [{"reverse_colors": True}]
            async with transaction(pool, site_id=site, user_id=bob) as conn:
                await conn.execute(
                    "INSERT INTO atlas.preferences (site_id, owner_id, id, reverse_colors)"
                    " VALUES (%s, %s, 'main', false)", (site, bob))
                rows = await (await conn.execute("SELECT owner_id FROM atlas.preferences")).fetchall()
                assert rows == [{"owner_id": bob}]
        finally:
            await pool.close()

    anyio.run(scenario)


def test_api_cannot_reach_another_member(service, stub):
    alice = service.client()
    bob = service.client()
    login(alice, stub, "alice", invite=service.invite(ALICE))
    login(bob, stub, "bob", invite=service.invite(BOB))
    alice_session = alice.get("/api/v1/me").json()["session"]["id"]
    foreign = bob.delete(f"/api/v1/me/sessions/{alice_session}", headers={"X-CSRF-Token": csrf_of(bob)})
    unknown = bob.delete("/api/v1/me/sessions/00000000-0000-4000-8000-000000000000",
                         headers={"X-CSRF-Token": csrf_of(bob)})
    assert foreign.status_code == unknown.status_code == 404
    assert foreign.json()["code"] == unknown.json()["code"] == "not_found"
    assert alice.get("/api/v1/me").status_code == 200
    assert alice_session not in [row["id"] for row in bob.get("/api/v1/me/sessions").json()["sessions"]]
