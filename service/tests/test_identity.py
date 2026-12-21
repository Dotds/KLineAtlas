"""R08-2 识别同一人 · AC08-2。"""
from .helpers import csrf_of, login
from .oidc_stub import Identity

ALICE = "lin.an@example.test"


def test_returning_member_is_recognised_by_issuer_and_subject(service, stub):
    assert login(service.client(), stub, "alice", invite=service.invite(ALICE)).status_code == 200
    again = service.client()
    assert login(again, stub, "alice").status_code == 200
    assert again.get("/api/v1/me").json()["user"]["display_name"] == "林安"
    assert service.scalar("SELECT count(*) FROM atlas.users") == 1
    assert service.scalar("SELECT count(*) FROM atlas.identities") == 1
    assert service.scalar("SELECT count(*) FROM atlas.sessions WHERE revoked_at IS NULL") == 2


def test_identity_without_membership_cannot_log_in(service, stub):
    client = service.client()
    response = login(client, stub, "carol")
    assert response.status_code == 403 and "尚未开通本站" in response.text
    assert "atlas_session" not in client.cookies
    assert service.scalar("SELECT count(*) FROM atlas.users") == 0


def test_two_providers_same_email_are_not_merged(service, service_b, stub, stub_b):
    """AC08-2：两个提供方返回同一邮箱和不同主体时，不得合并偏好或会话。"""
    assert login(service.client(), stub, "alice", invite=service.invite(ALICE)).status_code == 200
    stub_b.identities["alice-alt"] = Identity("alice-alt-sub", ALICE, "林安")
    other = service_b.client()
    assert login(other, stub_b, "alice-alt", invite=service_b.invite(ALICE)).status_code == 200

    assert service.scalar("SELECT count(*) FROM atlas.users") == 2
    assert service.scalar("SELECT count(*) FROM atlas.identities") == 2
    assert service.scalar("SELECT count(DISTINCT issuer) FROM atlas.identities") == 2

    first = service.client()
    assert login(first, stub, "alice").status_code == 200
    saved = first.patch("/api/v1/me/preferences", json={"reverse_colors": True},
                        headers={"X-CSRF-Token": csrf_of(first), "If-Match": '"0"'})
    assert saved.status_code == 200

    assert other.get("/api/v1/me/preferences").json() == {"revision": 0, "reverse_colors": False}
    other_sessions = [row["id"] for row in other.get("/api/v1/me/sessions").json()["sessions"]]
    first_sessions = [row["id"] for row in first.get("/api/v1/me/sessions").json()["sessions"]]
    assert len(other_sessions) == 1 and first_sessions
    assert not set(other_sessions) & set(first_sessions)
    assert other.get("/api/v1/me").json()["site"]["slug"] == "test-site"


def test_email_change_follows_the_provider(service, stub):
    assert login(service.client(), stub, "alice", invite=service.invite(ALICE)).status_code == 200
    stub.identities["alice"].email = "lin.an.new@example.test"
    again = service.client()
    assert login(again, stub, "alice").status_code == 200
    assert again.get("/api/v1/me").json()["user"]["email_masked"] == "l***@example.test"
    assert service.scalar("SELECT email FROM atlas.users") == "lin.an.new@example.test"
    assert service.scalar("SELECT count(*) FROM atlas.users") == 1


def test_suspended_member_loses_access(service, stub):
    client = service.client()
    assert login(client, stub, "alice", invite=service.invite(ALICE)).status_code == 200
    service.execute("UPDATE atlas.memberships SET status = 'suspended'")
    response = client.get("/api/v1/me")
    assert response.status_code == 401 and response.json()["code"] == "membership_inactive"
    fresh = service.client()
    blocked = login(fresh, stub, "alice")
    assert blocked.status_code == 403 and "已暂停" in blocked.text
