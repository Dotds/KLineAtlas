"""R08-3 控制会话 · R08-4 撤销设备 · R08-5 安全换人（服务端） · AC08-3、AC08-4、AC08-6。"""
from .helpers import csrf_of, login, select_identity

ALICE = "lin.an@example.test"
BOB = "gu.ning@example.test"


def join(service, stub, identity: str, email: str):
    client = service.client()
    response = login(client, stub, identity, invite=service.invite(email))
    assert response.status_code == 200, response.text
    return client


def test_idle_session_locks_and_hides_the_old_page(service, stub):
    """AC08-3：只接收推送 31 分钟后受保护请求返回 401，重新确认身份前不显示旧页。"""
    client = join(service, stub, "alice", ALICE)
    before = service.scalar("SELECT last_active_at FROM atlas.sessions")
    for _ in range(3):
        assert client.get("/api/v1/me").status_code == 200
        assert client.get("/api/v1/me/sessions").status_code == 200
    assert service.scalar("SELECT last_active_at FROM atlas.sessions") == before

    service.execute("UPDATE atlas.sessions SET last_active_at = now() - interval '31 minutes'")
    page = client.get("/", follow_redirects=False)
    assert page.status_code == 303
    assert page.headers["location"] == "/login?reason=session_locked&return_to=/"
    assert "林安" not in page.text
    blocked = client.get("/api/v1/me")
    assert blocked.status_code == 401
    assert blocked.json()["code"] in ("session_locked", "unauthenticated")
    assert service.scalar("SELECT count(*) FROM atlas.sessions WHERE revoked_at IS NULL") == 0
    assert login(service.client(), stub, "alice").status_code == 200


def test_absolute_session_limit(service, stub):
    client = join(service, stub, "alice", ALICE)
    service.execute("UPDATE atlas.sessions SET created_at = now() - interval '13 hours',"
                    " last_active_at = now() - interval '1 minute', expires_at = now() - interval '1 second'")
    response = client.get("/api/v1/me")
    assert response.status_code == 401 and response.json()["code"] == "session_expired"


def test_only_user_actions_extend_the_session(service, stub):
    client = join(service, stub, "alice", ALICE)
    service.execute("UPDATE atlas.sessions SET last_active_at = now() - interval '29 minutes'")
    assert client.get("/api/v1/me").status_code == 200
    assert service.scalar("SELECT last_active_at <= now() - interval '29 minutes' FROM atlas.sessions") is True
    assert client.post("/api/v1/me/touch").status_code == 403
    assert client.post("/api/v1/me/touch", headers={"X-CSRF-Token": csrf_of(client)}).status_code == 204
    assert service.scalar("SELECT last_active_at > now() - interval '5 seconds' FROM atlas.sessions") is True


def test_revoking_another_device(service, stub):
    """AC08-4：两个设备在线，撤销另一个，另一台再请求被拒，当前设备可用。"""
    first = join(service, stub, "alice", ALICE)
    second = service.client()
    assert login(second, stub, "alice").status_code == 200
    rows = first.get("/api/v1/me/sessions").json()["sessions"]
    assert len(rows) == 2 and sum(row["current"] for row in rows) == 1
    other = next(row["id"] for row in rows if not row["current"])
    assert first.get("/api/v1/me").json()["session"]["id"] != other
    revoked = first.delete(f"/api/v1/me/sessions/{other}", headers={"X-CSRF-Token": csrf_of(first)})
    assert revoked.status_code == 204
    assert second.get("/api/v1/me").status_code == 401
    assert first.get("/api/v1/me").status_code == 200
    assert len(first.get("/api/v1/me/sessions").json()["sessions"]) == 1


def test_revoking_own_current_session_logs_out(service, stub):
    client = join(service, stub, "alice", ALICE)
    current = client.get("/api/v1/me").json()["session"]["id"]
    response = client.delete(f"/api/v1/me/sessions/{current}", headers={"X-CSRF-Token": csrf_of(client)})
    assert response.status_code == 204
    assert client.get("/api/v1/me").status_code == 401


def test_revoking_current_session_accepts_non_canonical_id(service, stub):
    client = join(service, stub, "alice", ALICE)
    current = client.get("/api/v1/me").json()["session"]["id"]
    response = client.delete(f"/api/v1/me/sessions/{current.upper()}",
                             headers={"X-CSRF-Token": csrf_of(client)})
    assert response.status_code == 204
    assert client.get("/api/v1/me").status_code == 401


def test_malformed_session_reference_is_not_found(service, stub):
    client = join(service, stub, "alice", ALICE)
    response = client.delete("/api/v1/me/sessions/not-a-uuid", headers={"X-CSRF-Token": csrf_of(client)})
    assert response.status_code == 404 and response.json()["code"] == "not_found"
    assert client.get("/api/v1/me").status_code == 200


def test_logout_is_idempotent(service, stub):
    client = join(service, stub, "alice", ALICE)
    first = client.post("/api/v1/logout", json={"scope": "current"}, headers={"X-CSRF-Token": csrf_of(client)})
    assert first.status_code == 204
    assert "atlas_session" not in client.cookies
    again = client.post("/api/v1/logout", json={"scope": "current"})
    assert again.status_code == 204
    assert client.get("/api/v1/me").status_code == 401
    assert service.scalar("SELECT count(*) FROM atlas.sessions WHERE revoked_at IS NULL") == 0


def test_logout_all_requires_recent_authentication(service, stub):
    first = join(service, stub, "alice", ALICE)
    second = service.client()
    assert login(second, stub, "alice").status_code == 200
    service.execute("UPDATE atlas.sessions SET last_auth_at = now() - interval '10 minutes'")
    blocked = first.post("/api/v1/logout", json={"scope": "all"}, headers={"X-CSRF-Token": csrf_of(first)})
    assert blocked.status_code == 401 and blocked.json()["code"] == "step_up_required"
    assert blocked.json()["details"]["reauth_url"] == "/auth/step-up?return_to=/sessions"
    assert second.get("/api/v1/me").status_code == 200

    assert first.get("/auth/step-up", params={"return_to": "/sessions"}).status_code == 200
    confirmed = first.post("/auth/begin", data={"step_up": "1", "return_to": "/sessions"})
    assert confirmed.status_code == 200 and confirmed.url.path == "/sessions"
    assert service.scalar("SELECT count(*) FROM atlas.sessions"
                          " WHERE last_auth_at > now() - interval '1 minute' AND revoked_at IS NULL") == 1
    done = first.post("/api/v1/logout", json={"scope": "all"}, headers={"X-CSRF-Token": csrf_of(first)})
    assert done.status_code == 204
    assert second.get("/api/v1/me").status_code == 401


def test_step_up_requires_the_same_identity(service, stub):
    """再次认证必须由当前会话本人的同一身份完成；通过后轮换会话令牌。"""
    client = join(service, stub, "alice", ALICE)
    old_token = client.cookies.get("atlas_session")
    service.execute("UPDATE atlas.sessions SET last_auth_at = now() - interval '10 minutes'")
    blocked = client.post("/api/v1/logout", json={"scope": "all"}, headers={"X-CSRF-Token": csrf_of(client)})
    assert blocked.status_code == 401

    # 换成另一个没有任何成员记录的身份，不能抬高林安的会话。
    select_identity(client, stub, "bob")
    assert client.get("/auth/step-up", params={"return_to": "/sessions"}).status_code == 200
    refused = client.post("/auth/begin", data={"step_up": "1", "return_to": "/sessions"})
    assert refused.status_code == 403 and "不符" in refused.text
    assert service.scalar("SELECT last_auth_at <= now() - interval '10 minutes' FROM atlas.sessions") is True
    assert client.post("/api/v1/logout", json={"scope": "all"},
                       headers={"X-CSRF-Token": csrf_of(client)}).status_code == 401

    select_identity(client, stub, "alice")
    confirmed = client.post("/auth/begin", data={"step_up": "1", "return_to": "/sessions"})
    assert confirmed.status_code == 200 and confirmed.url.path == "/sessions"
    assert client.cookies.get("atlas_session") != old_token
    stale = service.client()
    stale.cookies.set("atlas_session", old_token, domain="localhost.local")
    refused = stale.get("/api/v1/me")
    assert f"atlas_session={old_token}" in refused.request.headers.get("cookie", "")
    assert refused.status_code == 401
    assert client.post("/api/v1/logout", json={"scope": "all"},
                       headers={"X-CSRF-Token": csrf_of(client)}).status_code == 204


def test_logout_rejects_unknown_fields(service, stub):
    client = join(service, stub, "alice", ALICE)
    response = client.post("/api/v1/logout", json={"scope": "current", "owner_id": "x"},
                           headers={"X-CSRF-Token": csrf_of(client)})
    assert response.status_code == 422 and response.json()["details"] == {"fields": ["owner_id"]}
    assert client.get("/api/v1/me").status_code == 200


def test_lock_marker_completes_the_logout_on_the_next_request(service, stub):
    """退出失败后留下的标记：下次请求由服务器直接撤销会话，刷新或新标签页都看不到内容。"""
    client = join(service, stub, "alice", ALICE)
    client.cookies.set("atlas_lock", "1", domain="localhost.local")
    api = client.get("/api/v1/me")
    assert "atlas_lock=1" in api.request.headers.get("cookie", "")
    assert api.status_code == 401 and api.json()["code"] == "logged_out"
    assert any(c.startswith("atlas_lock=") and "Max-Age=0" in c
               for c in api.headers.get_list("set-cookie"))
    assert service.scalar("SELECT count(*) FROM atlas.sessions WHERE revoked_at IS NULL") == 0

    other = join(service, stub, "bob", BOB)
    other.cookies.set("atlas_lock", "1", domain="localhost.local")
    page = other.get("/", follow_redirects=False)
    assert page.status_code == 303
    assert page.headers["location"] == "/login?reason=logged_out&return_to=/"
    landing = other.get(page.headers["location"])
    assert "已退出" in landing.text and "顾宁" not in landing.text


def test_lock_marker_only_affects_the_browser_it_is_in(service, stub):
    alice = join(service, stub, "alice", ALICE)
    bob = join(service, stub, "bob", BOB)
    alice.cookies.set("atlas_lock", "1", domain="localhost.local")
    assert alice.get("/api/v1/me").status_code == 401
    assert bob.get("/api/v1/me").status_code == 200
    assert service.scalar("SELECT count(*) FROM atlas.sessions WHERE revoked_at IS NULL") == 1


def test_logout_all_only_affects_own_sessions(service, stub):
    alice = join(service, stub, "alice", ALICE)
    bob = join(service, stub, "bob", BOB)
    second = service.client()
    assert login(second, stub, "alice").status_code == 200
    done = alice.post("/api/v1/logout", json={"scope": "all"}, headers={"X-CSRF-Token": csrf_of(alice)})
    assert done.status_code == 204
    assert second.get("/api/v1/me").status_code == 401
    assert bob.get("/api/v1/me").status_code == 200


def test_logout_requires_csrf_and_same_origin(service, stub):
    client = join(service, stub, "alice", ALICE)
    token = csrf_of(client)
    assert client.post("/api/v1/logout", json={"scope": "current"}).status_code == 403
    assert client.post("/api/v1/logout", json={"scope": "current"},
                       headers={"X-CSRF-Token": "wrong"}).status_code == 403
    assert client.post("/api/v1/logout", json={"scope": "current"},
                       headers={"X-CSRF-Token": token, "origin": "https://evil.example"}).status_code == 403
    assert client.post("/api/v1/logout", json={"scope": "everything"},
                       headers={"X-CSRF-Token": token}).status_code == 422
    assert client.get("/api/v1/me").status_code == 200


def test_logout_form_redirects_to_login(service, stub):
    client = join(service, stub, "alice", ALICE)
    response = client.post("/api/v1/logout", data={"scope": "current", "csrf_token": csrf_of(client)})
    assert response.status_code == 200 and response.url.path == "/login"
    assert "已退出" in response.text and "林安" not in response.text
    assert client.get("/api/v1/me").status_code == 401


def test_deep_link_reauthenticates_and_shows_only_the_new_member(service, stub):
    """AC08-6：使用退出前的私人链接登录其他账号，只看到该账号自己的空白内容。"""
    alice = join(service, stub, "alice", ALICE)
    page = alice.get("/sessions")
    assert page.status_code == 200 and "当前设备" in page.text
    assert alice.post("/api/v1/logout", json={"scope": "current"},
                      headers={"X-CSRF-Token": csrf_of(alice)}).status_code == 204
    token = service.invite(BOB)

    fresh = service.client()
    select_identity(fresh, stub, "bob")
    guarded = fresh.get("/sessions", follow_redirects=False)
    assert guarded.status_code == 303
    assert guarded.headers["location"] == "/login?reason=unauthenticated&return_to=/sessions"
    landing = fresh.get(guarded.headers["location"])
    assert landing.status_code == 200 and "林安" not in landing.text

    joined = fresh.get("/auth/start", params={"invite": token, "return_to": "/sessions"})
    assert joined.status_code == 200 and "林安" not in joined.text
    response = fresh.post("/auth/begin", data={"invite": token, "return_to": "/sessions"})
    assert response.status_code == 200 and response.url.path == "/sessions"
    assert "林安" not in response.text
    assert fresh.get("/api/v1/me").json()["user"]["display_name"] == "顾宁"
    assert len(fresh.get("/api/v1/me/sessions").json()["sessions"]) == 1


def test_unknown_deep_link_falls_back_to_personal_home(service, stub):
    client = service.client()
    response = login(client, stub, "alice", invite=service.invite(ALICE), return_to="/nope")
    assert response.status_code == 200 and response.url.path == "/"
    assert client.get("/nope", follow_redirects=False).status_code == 404
