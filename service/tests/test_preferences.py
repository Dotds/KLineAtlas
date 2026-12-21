"""第一个隔离对象：涨跌配色偏好。"""
from concurrent.futures import ThreadPoolExecutor

import httpx

from .helpers import UA, csrf_of, login

ALICE = "lin.an@example.test"
BOB = "gu.ning@example.test"


def join(service, stub, identity: str, email: str):
    client = service.client()
    assert login(client, stub, identity, invite=service.invite(email)).status_code == 200
    return client


def test_default_and_versioned_updates(service, stub):
    client = join(service, stub, "alice", ALICE)
    assert client.get("/api/v1/me/preferences").json() == {"revision": 0, "reverse_colors": False}
    token = csrf_of(client)
    first = client.patch("/api/v1/me/preferences", json={"reverse_colors": True},
                         headers={"X-CSRF-Token": token, "If-Match": '"0"'})
    assert first.status_code == 200 and first.json() == {"revision": 1, "reverse_colors": True}
    stale = client.patch("/api/v1/me/preferences", json={"reverse_colors": False},
                         headers={"X-CSRF-Token": token, "If-Match": '"0"'})
    assert stale.status_code == 412 and stale.json()["details"] == {"revision": 1}
    second = client.patch("/api/v1/me/preferences", json={"reverse_colors": False},
                          headers={"X-CSRF-Token": token, "If-Match": '"1"'})
    assert second.status_code == 200 and second.json() == {"revision": 2, "reverse_colors": False}
    assert client.get("/api/v1/me/preferences").json() == {"revision": 2, "reverse_colors": False}


def test_update_validation(service, stub):
    client = join(service, stub, "alice", ALICE)
    token = csrf_of(client)
    good = {"X-CSRF-Token": token, "If-Match": '"0"'}
    cases = [
        ({"X-CSRF-Token": token}, {"reverse_colors": True}, 428),
        ({"X-CSRF-Token": token, "If-Match": "0"}, {"reverse_colors": True}, 400),
        ({"X-CSRF-Token": token, "If-Match": '"abc"'}, {"reverse_colors": True}, 400),
        ({"X-CSRF-Token": token, "If-Match": b'"\xb2"'}, {"reverse_colors": True}, 400),
        (good, {"reverse_colors": True, "theme": "dark"}, 422),
        (good, {"reverse_colors": 1}, 422),
        (good, {"reverse_colors": "true"}, 422),
        (good, {}, 422),
        ({"If-Match": '"0"'}, {"reverse_colors": True}, 403),
        ({"X-CSRF-Token": "wrong", "If-Match": '"0"'}, {"reverse_colors": True}, 403),
    ]
    for headers, body, expected in cases:
        response = client.patch("/api/v1/me/preferences", json=body, headers=headers)
        assert response.status_code == expected, (body, response.text)
        assert "trace_id" in response.json()
    assert client.patch("/api/v1/me/preferences", data={"reverse_colors": "true"},
                        headers=good).status_code == 400
    assert client.patch("/api/v1/me/preferences", content=b"[true]",
                        headers={**good, "content-type": "application/json"}).status_code == 400
    assert client.get("/api/v1/me/preferences").json() == {"revision": 0, "reverse_colors": False}


def test_update_counts_as_user_action(service, stub):
    client = join(service, stub, "alice", ALICE)
    service.execute("UPDATE atlas.sessions SET last_active_at = now() - interval '29 minutes'")
    saved = client.patch("/api/v1/me/preferences", json={"reverse_colors": True},
                         headers={"X-CSRF-Token": csrf_of(client), "If-Match": '"0"'})
    assert saved.status_code == 200
    assert service.scalar("SELECT last_active_at > now() - interval '5 seconds' FROM atlas.sessions") is True


def test_concurrent_first_write_has_one_winner(service, stub):
    client = join(service, stub, "alice", ALICE)
    token, session = csrf_of(client), client.cookies.get("atlas_session")

    def attempt(value: bool) -> httpx.Response:
        with httpx.Client(base_url=service.base_url, timeout=20,
                          headers={"user-agent": UA, "origin": service.url},
                          cookies={"atlas_session": session, "atlas_csrf": token}) as one:
            return one.patch("/api/v1/me/preferences", json={"reverse_colors": value},
                             headers={"X-CSRF-Token": token, "If-Match": '"0"'})

    with ThreadPoolExecutor(4) as pool:
        futures = [pool.submit(attempt, index % 2 == 0) for index in range(4)]
        results = [future.result() for future in futures]
    assert sorted(result.status_code for result in results) == [200, 412, 412, 412]
    assert client.get("/api/v1/me/preferences").json()["revision"] == 1


def test_member_cannot_write_another_members_row(service, stub):
    alice = join(service, stub, "alice", ALICE)
    bob = join(service, stub, "bob", BOB)
    assert alice.patch("/api/v1/me/preferences", json={"reverse_colors": True},
                       headers={"X-CSRF-Token": csrf_of(alice), "If-Match": '"0"'}).status_code == 200
    blocked = bob.patch("/api/v1/me/preferences", json={"reverse_colors": False},
                        headers={"X-CSRF-Token": csrf_of(bob), "If-Match": '"1"'})
    assert blocked.status_code == 412 and blocked.json()["details"] == {"revision": 0}
    assert bob.get("/api/v1/me/preferences").json() == {"revision": 0, "reverse_colors": False}
