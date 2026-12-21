"""R08-1 受邀加入 · AC08-1 · ISO-09。"""
from concurrent.futures import ThreadPoolExecutor
from urllib.parse import parse_qs, urlsplit

from .helpers import begin_flow, complete_flow, login, select_identity

ALICE = "lin.an@example.test"
BOB = "gu.ning@example.test"


def members(service) -> int:
    return service.scalar("SELECT count(*) FROM atlas.memberships")


def test_join_creates_exactly_one_member(service, stub):
    client = service.client()
    token = service.invite(ALICE)
    assert login(client, stub, "alice", invite=token).status_code == 200
    assert members(service) == 1
    assert service.scalar("SELECT count(*) FROM atlas.invitations WHERE consumed_at IS NOT NULL") == 1
    assert service.scalar("SELECT count(*) FROM atlas.sessions WHERE revoked_at IS NULL") == 1


def test_authorization_request_uses_pkce_state_and_nonce(service, stub):
    client = service.client()
    select_identity(client, stub, "alice")
    token = service.invite(ALICE)
    client.get("/auth/start", params={"invite": token})
    response = begin_flow(client, token)
    assert response.status_code == 303
    query = parse_qs(urlsplit(response.headers["location"]).query)
    assert query["response_type"] == ["code"]
    assert query["client_id"] == [stub.client_id]
    assert query["redirect_uri"] == [service.url + "/auth/callback"]
    assert query["code_challenge_method"] == ["S256"] and query["code_challenge"][0]
    assert query["nonce"][0] and query["state"][0]
    assert "openid" in query["scope"][0]
    assert "code_verifier" not in query and "client_secret" not in query


def test_same_link_two_callbacks_keeps_one_member(service, stub):
    """AC08-1：同一链接完成两次回调，成员计数只增加一。"""
    token = service.invite(ALICE)
    one, two = service.client(), service.client()
    for client in (one, two):
        select_identity(client, stub, "alice")
        assert client.get("/auth/start", params={"invite": token}).status_code == 200
    first, second = begin_flow(one, token), begin_flow(two, token)
    with ThreadPoolExecutor(2) as pool:
        futures = [pool.submit(complete_flow, one, first), pool.submit(complete_flow, two, second)]
        results = [future.result() for future in futures]
    assert [r.status_code for r in results] == [200, 200]
    assert members(service) == 1
    assert service.scalar("SELECT count(*) FROM atlas.users") == 1
    assert service.scalar("SELECT count(*) FROM atlas.sessions WHERE revoked_at IS NULL") == 2


def test_consumed_link_is_not_reusable(service, stub):
    token = service.invite(ALICE)
    assert login(service.client(), stub, "alice", invite=token).status_code == 200
    again = service.client()
    select_identity(again, stub, "alice")
    page = again.get("/auth/start", params={"invite": token})
    assert page.status_code == 409 and "已被使用" in page.text
    assert begin_flow(again, token).status_code == 410
    assert members(service) == 1


def test_concurrent_callbacks_from_different_identities(service, stub):
    token = service.invite(ALICE)
    one, two = service.client(), service.client()
    select_identity(one, stub, "alice")
    select_identity(two, stub, "bob")
    one.get("/auth/start", params={"invite": token})
    two.get("/auth/start", params={"invite": token})
    first, second = begin_flow(one, token), begin_flow(two, token)
    with ThreadPoolExecutor(2) as pool:
        futures = [pool.submit(complete_flow, one, first), pool.submit(complete_flow, two, second)]
        statuses = sorted(future.result().status_code for future in futures)
    assert statuses[0] == 200 and statuses[1] in (403, 409)
    assert members(service) == 1
    assert service.scalar("SELECT u.email FROM atlas.invitations i JOIN atlas.users u ON u.id = i.consumed_by") == ALICE


def test_expired_invite_only_prompts_reapply(service, stub):
    """AC08-1：过期链接只提示重新申请。"""
    token = service.invite(ALICE, ttl_seconds=3600)
    service.execute("UPDATE atlas.invitations SET created_at = now() - interval '2 hours',"
                    " expires_at = now() - interval '1 second'")
    client = service.client()
    select_identity(client, stub, "alice")
    page = client.get("/auth/start", params={"invite": token})
    assert page.status_code == 410 and "已过期" in page.text
    assert begin_flow(client, token).status_code == 410
    assert members(service) == 0


def test_invite_is_bound_to_the_invited_address(service, stub):
    token = service.invite(ALICE)
    client = service.client()
    select_identity(client, stub, "bob")
    page = client.get("/auth/start", params={"invite": token})
    assert page.status_code == 200 and "l***@example.test" in page.text and ALICE not in page.text
    response = complete_flow(client, begin_flow(client, token))
    assert response.status_code == 403 and "与受邀地址不符" in response.text
    assert members(service) == 0
    # 邀请没有被消费，受邀人本人仍可使用。
    assert login(service.client(), stub, "alice", invite=token).status_code == 200


def test_unverified_email_is_rejected(service, stub):
    token = service.invite(ALICE)
    response = login(service.client(), stub, "unverified", invite=token)
    assert response.status_code == 403 and "尚未确认邮箱" in response.text
    assert members(service) == 0


def test_resend_invalidates_the_previous_invite(service, stub):
    """ISO-09：重发使旧邀请失效。"""
    first = service.invite(ALICE)
    second = service.invite(ALICE)
    client = service.client()
    select_identity(client, stub, "alice")
    page = client.get("/auth/start", params={"invite": first})
    assert page.status_code == 410 and "已失效" in page.text
    assert login(service.client(), stub, "alice", invite=second).status_code == 200


def test_invite_token_leaves_the_address(service, stub):
    """令牌只在第一次请求的地址里出现，之后改用短时 Cookie。"""
    token = service.invite(ALICE)
    client = service.client()
    select_identity(client, stub, "alice")
    first = client.get("/auth/start", params={"invite": token}, follow_redirects=False)
    assert first.status_code == 303 and first.headers["location"] == "/auth/start"
    cookie = next(c for c in first.headers.get_list("set-cookie") if c.startswith("atlas_invite="))
    assert "HttpOnly" in cookie and "Path=/auth" in cookie and "SameSite=lax" in cookie
    page = client.get(first.headers["location"])
    assert page.status_code == 200 and token not in page.text and ALICE not in page.text
    assert str(page.url) == service.base_url + "/auth/start"
    begun = client.post("/auth/begin", data={"from_join": "1"}, follow_redirects=False)
    assert begun.status_code == 303
    assert any(c.startswith("atlas_invite=") and "Max-Age=0" in c
               for c in begun.headers.get_list("set-cookie"))
    assert complete_flow(client, begun).status_code == 200
    assert login(service.client(), stub, "alice").status_code == 200


def test_stale_invite_cookie_does_not_hijack_login(service, stub):
    """打开过邀请链接但没走完：同一台电脑上的成员正常登录不受影响。"""
    client = service.client()
    assert login(client, stub, "bob", invite=service.invite(BOB)).status_code == 200
    token = service.invite(ALICE)
    assert client.get("/auth/start", params={"invite": token}).status_code == 200
    assert client.cookies.get("atlas_invite") == token
    # 没有确认页的 from_join 标记：按登录处理，不消费遗留的邀请 Cookie。
    select_identity(client, stub, "bob")
    response = client.post("/auth/begin", data={})
    assert response.status_code == 200 and response.url.path == "/"
    assert client.cookies.get("atlas_invite") is None


def test_login_page_clears_the_invite_cookie(service, stub):
    client = service.client()
    token = service.invite(ALICE)
    assert client.get("/auth/start", params={"invite": token}).status_code == 200
    assert client.cookies.get("atlas_invite") == token
    assert client.get("/login").status_code == 200
    assert client.cookies.get("atlas_invite") is None


def test_failed_join_clears_the_invite_cookie(service, stub):
    token = service.invite(ALICE)
    client = service.client()
    select_identity(client, stub, "alice")
    assert client.get("/auth/start", params={"invite": token}).status_code == 200
    assert client.cookies.get("atlas_invite") == token
    service.execute("UPDATE atlas.invitations SET created_at = now() - interval '2 hours',"
                    " expires_at = now() - interval '1 second'")
    failed = client.post("/auth/begin", data={"from_join": "1"}, follow_redirects=False)
    assert failed.status_code == 410
    assert client.cookies.get("atlas_invite") is None


def test_unknown_invite_is_not_accepted(service, stub):
    client = service.client()
    select_identity(client, stub, "alice")
    page = client.get("/auth/start", params={"invite": "not-a-token"})
    assert page.status_code == 404
    assert begin_flow(client, "not-a-token").status_code == 410
    assert members(service) == 0


def test_callback_is_single_use_and_bound_to_the_browser(service, stub):
    token = service.invite(ALICE)
    client = service.client()
    select_identity(client, stub, "alice")
    client.get("/auth/start", params={"invite": token})
    at_provider = client.get(begin_flow(client, token).headers["location"], follow_redirects=False)
    callback = at_provider.headers["location"]
    other = service.client()
    assert other.get(callback).status_code == 400
    assert client.get(callback).status_code == 200
    replay = client.get(callback)
    assert replay.status_code == 400 and "无效或已过期" in replay.text
    assert members(service) == 1


def test_tampered_state_is_rejected(service, stub):
    token = service.invite(ALICE)
    client = service.client()
    select_identity(client, stub, "alice")
    client.get("/auth/start", params={"invite": token})
    at_provider = client.get(begin_flow(client, token).headers["location"], follow_redirects=False)
    callback = at_provider.headers["location"].replace("state=", "state=x", 1)
    assert client.get(callback).status_code == 400
    assert members(service) == 0


def test_tampered_id_tokens_are_rejected(service, stub):
    token = service.invite(ALICE)
    for identity in ("wrong-aud", "wrong-nonce", "expired", "wrong-issuer", "no-email"):
        client = service.client()
        select_identity(client, stub, identity)
        client.get("/auth/start", params={"invite": token})
        response = complete_flow(client, begin_flow(client, token))
        assert response.status_code == 401, identity
        assert "身份确认失败" in response.text
        assert "atlas_session" not in client.cookies
    assert members(service) == 0
