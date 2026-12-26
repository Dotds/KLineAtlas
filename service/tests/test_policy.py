"""Local release acceptance checks. Only run with the isolated test server."""

import asyncio, time, threading
from concurrent.futures import ThreadPoolExecutor
from atlas_service import migrate
from .test_authz import org, grant, allow
from .org import write, version_of

a = "i_xshg_603728"
b = "i_xshg_600519"


def resp(org, action, item):
    return org.alice.get(
        "/api/v1/" + action, params={"instrument_id": item}
    ).status_code


def test_matrix_ac09_2_3(org):
    grant(org, org.alice_id, [allow([a], ["quote"]), allow([b], ["bars"])])
    result = [resp(org, op, i) for i in [a, b] for op in ["quotes", "bars"]]
    assert result == [200, 403, 403, 200]


def test_discovery_vs_specific_right(org):
    grant(org, org.alice_id, [allow(["ALL"], ["discover"]), allow([a], ["quote"])])
    assert len(org.alice.get("/api/v1/instruments").json()["items"]) == 2
    assert [resp(org, "quotes", i) for i in [a, b]] == [200, 403]


def test_empty_scope_means_no_instrument(org):
    grant(org, org.alice_id, [allow([a], ["discover"]), allow([], ["bars"])])
    assert resp(org, "bars", a) == 403


def test_deny_scoped_to_exact_action(org):
    grant(
        org,
        org.alice_id,
        [
            allow(["ALL"], ["quote", "bars"]),
            {**allow([b], ["quote"]), "effect": "deny"},
        ],
    )
    assert [resp(org, op, i) for i in [a, b] for op in ["quotes", "bars"]] == [
        200,
        200,
        403,
        200,
    ]


def test_in_flight_ac09_4(org):
    grant(org, org.alice_id, [allow([a], ["quote"])])
    start = threading.Event()
    done = threading.Event()
    original = org.market.quotes

    async def delayed(items):
        start.set()
        assert await asyncio.to_thread(done.wait, 8)
        return await original(items)

    org.market.quotes = delayed
    with ThreadPoolExecutor(1) as worker:
        request = worker.submit(resp, org, "quotes", a)
        try:
            assert start.wait(4)
            grant(org, org.alice_id, [])
        finally:
            done.set()
        assert [request.result(), resp(org, "quotes", a)] == [403, 403]


def test_repeat_transfer_after_expiration(org):
    params = {"to_member_id": str(org.admin_id), "reason": "test"}
    url = "/api/v1/admin/transfers"
    first = write(org.owner, "POST", url, params)
    assert first.status_code == 201
    org.service.execute(
        "UPDATE atlas.transfers SET created_at=now()-interval '2 days',expires_at=now()-interval '1 hour'"
    )
    assert (
        write(org.admin, "POST", url + "/" + first.json()["id"] + "/accept").status_code
        == 409
    )
    assert write(org.owner, "POST", url, params).status_code == 201


def test_state_preserved_after_conflict(org):
    path = f"/api/v1/admin/members/{org.alice_id}/grants"
    version = version_of(org.service, org.alice_id)

    def modify(item):
        return write(
            org.owner,
            "PUT",
            path,
            {"grants": [allow([item], ["quote"])], "reason": "test"},
            version,
        )

    with ThreadPoolExecutor(2) as worker:
        with org.service.owner() as conn:
            conn.execute(
                "SELECT id FROM atlas.memberships WHERE id=%s FOR NO KEY UPDATE",
                (org.alice_id,),
            )
            jobs = [worker.submit(modify, item) for item in (a, b)]
            time.sleep(0.6)
            conn.commit()
        statuses = [job.result().status_code for job in jobs]
    assert sorted(statuses) == [200, 412]
    assert version_of(org.service, org.alice_id) == version + 1
    assert (
        org.service.scalar(
            "SELECT count(*) FROM atlas.audit_log WHERE action='grants.replace'"
        )
        == 1
    )
    assert (
        org.service.scalar("SELECT count(*) FROM atlas.grants WHERE revoked_at IS NULL")
        == 1
    )


def test_migrate_twice(database):
    assert migrate.apply(database["owner_url"]) == []


def test_specific_admin_scope_stays_empty_without_delegation(org):
    # R09-2 and ACCESS.md: no delegated markets set for this manager.
    member = org.alice_id
    assert org.admin.get("/api/v1/me/capabilities").json()["markets"] == []
    result = write(
        org.admin,
        "PUT",
        f"/api/v1/admin/members/{member}/grants",
        {"grants": [allow([a], ["quote"])], "reason": "test"},
        version_of(org.service, member),
    )
    assert [result.status_code, resp(org, "quotes", a)] == [403, 403]


def test_audit_role_is_read_only(org):
    org.service.execute(
        "UPDATE atlas.memberships SET role='auditor' WHERE id=%s", (org.alice_id,)
    )
    assert org.alice.get("/api/v1/me").json()["role"] == "auditor"
    grant(org, org.alice_id, [allow([a], ["quote"])])
    assert resp(org, "quotes", a) == 403


def test_owner_delegation_and_role_reset(org):
    url = f"/api/v1/admin/members/{org.admin_id}/govern"
    body = {"delegations": [allow([a], ["quote"])], "reason": "restricted"}
    assert (
        write(
            org.owner, "PUT", url, body, version_of(org.service, org.admin_id)
        ).status_code
        == 200
    )
    path = f"/api/v1/admin/members/{org.alice_id}/grants"
    for item, expected in [(b, 403), (a, 200)]:
        r = write(
            org.admin,
            "PUT",
            path,
            {"grants": [allow([item], ["quote"])], "reason": "test"},
            version_of(org.service, org.alice_id),
        )
        assert r.status_code == expected
    assert (
        write(
            org.owner,
            "PUT",
            url,
            {"role": "member", "reason": "change"},
            version_of(org.service, org.admin_id),
        ).status_code
        == 200
    )
    assert org.admin.get("/api/v1/me").status_code == 401


def test_revoke_device_directory_and_binding(org):
    from .helpers import csrf_of

    assert (
        org.alice.get(
            "/api/v1/me", headers={"X-CSRF-Token": csrf_of(org.dave)}
        ).status_code
        == 401
    )
    assert org.admin.get("/api/v1/admin/directory").json()["items"] == []
    assert len(org.owner.get("/api/v1/admin/directory").json()["items"]) == 3
    assert (
        write(
            org.admin,
            "POST",
            f"/api/v1/admin/members/{org.alice_id}/revoke",
            {"reason": "test"},
            version_of(org.service, org.alice_id),
        ).json()["revoked"]
        == 1
    )
    assert org.alice.get("/api/v1/me").status_code == 401


def test_scheduled_access_does_not_apply_early(org):
    from datetime import datetime, timezone, timedelta

    start = datetime.now(timezone.utc) + timedelta(days=1)
    grant(
        org, org.alice_id, [{**allow([a], ["quote"]), "valid_from": start.isoformat()}]
    )
    assert resp(org, "quotes", a) == 403
    doc = org.owner.get(f"/api/v1/admin/members/{org.alice_id}/policy").json()
    assert datetime.fromisoformat(doc["grants"][0]["valid_from"]) == start
