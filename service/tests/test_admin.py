"""R09-1、R09-5、R09-6 · AC09-1、AC09-5、AC09-6 · ISO-05、ISO-10。"""
import json

from .helpers import login
from .oidc_stub import Identity
from .org import ALICE, setup_site, version_of, write

MISSING = "00000000-0000-4000-8000-000000000000"


def test_admin_suspends_member_and_peers_are_refused(service, stub):
    """AC09-1：管理员暂停普通成员成功，暂停同级被拒，恢复后旧会话仍不可用。"""
    org = setup_site(service, stub)
    version = version_of(service, org.alice_id)
    suspended = write(org.admin, "PATCH", f"/api/v1/admin/members/{org.alice_id}",
                      {"status": "suspended", "reason": "违规"}, version)
    assert suspended.status_code == 200 and suspended.json()["authz_version"] == version + 1
    assert org.alice.get("/api/v1/me").status_code == 401

    peer = write(org.admin, "PATCH", f"/api/v1/admin/members/{org.owner_id}",
                 {"status": "suspended", "reason": "越权"}, version_of(service, org.owner_id))
    missing = write(org.admin, "PATCH", f"/api/v1/admin/members/{MISSING}",
                   {"status": "suspended", "reason": "x"}, 1)
    assert peer.status_code == missing.status_code == 404
    assert org.owner.get("/api/v1/me").status_code == 200

    restored = write(org.admin, "PATCH", f"/api/v1/admin/members/{org.alice_id}",
                     {"status": "active", "reason": "恢复"}, version + 1)
    assert restored.status_code == 200
    assert org.alice.get("/api/v1/me").status_code == 401
    assert login(service.client(), stub, "alice").status_code == 200


def test_management_requires_recent_authentication(service, stub):
    org = setup_site(service, stub)
    service.execute("UPDATE atlas.sessions SET last_auth_at = now() - interval '10 minutes'")
    stale = write(org.admin, "PATCH", f"/api/v1/admin/members/{org.alice_id}",
                  {"status": "suspended", "reason": "x"}, version_of(service, org.alice_id))
    assert stale.status_code == 401 and stale.json()["code"] == "step_up_required"
    assert org.alice.get("/api/v1/me").status_code == 200
    listed = org.admin.get("/api/v1/admin/members")
    assert listed.status_code == 200 and {m["role"] for m in listed.json()["members"]} == {"member"}


def test_owner_transfer_accepts_once(service, stub):
    """AC09-5：两次接受只有一次生效，站主总数仍为一；被拒、超时或取消时角色不变。"""
    org = setup_site(service, stub)
    created = write(org.owner, "POST", "/api/v1/admin/transfers",
                    {"to_member_id": str(org.admin_id), "reason": "交接"})
    assert created.status_code == 201
    transfer = created.json()["id"]
    assert write(org.owner, "POST", "/api/v1/admin/transfers",
                 {"to_member_id": str(org.admin_id), "reason": "重复"}).status_code == 409
    assert write(org.alice, "POST", f"/api/v1/admin/transfers/{transfer}/accept").status_code == 403

    second = service.client()
    assert login(second, stub, "bob").status_code == 200
    accepted = write(org.admin, "POST", f"/api/v1/admin/transfers/{transfer}/accept")
    assert accepted.status_code == 200 and accepted.json()["role"] == "owner"
    assert write(second, "POST", f"/api/v1/admin/transfers/{transfer}/accept").status_code == 401
    assert service.scalar("SELECT count(*) FROM atlas.memberships WHERE role = 'owner'") == 1
    assert service.scalar("SELECT role FROM atlas.memberships WHERE id = %s", (org.owner_id,)) == "admin"
    assert service.scalar("SELECT role FROM atlas.memberships WHERE id = %s", (org.admin_id,)) == "owner"
    assert org.owner.get("/api/v1/me").status_code == 401

    new_owner, old_owner = service.client(), service.client()
    assert login(new_owner, stub, "bob").status_code == 200
    assert login(old_owner, stub, "carol").status_code == 200
    cancelled = write(new_owner, "POST", "/api/v1/admin/transfers",
                      {"to_member_id": str(org.owner_id), "reason": "取消"})
    assert write(new_owner, "DELETE", f"/api/v1/admin/transfers/{cancelled.json()['id']}").status_code == 204
    assert write(old_owner, "POST", f"/api/v1/admin/transfers/{cancelled.json()['id']}/accept").status_code == 409
    expired = write(new_owner, "POST", "/api/v1/admin/transfers",
                    {"to_member_id": str(org.owner_id), "reason": "超时"}).json()["id"]
    service.execute("UPDATE atlas.transfers SET created_at = now() - interval '2 days',"
                    " expires_at = now() - interval '1 hour' WHERE id = %s", (expired,))
    assert write(old_owner, "POST", f"/api/v1/admin/transfers/{expired}/accept").status_code == 409
    assert service.scalar("SELECT role FROM atlas.memberships WHERE id = %s", (org.owner_id,)) == "admin"
    assert service.scalar("SELECT count(*) FROM atlas.memberships WHERE role = 'owner'") == 1


def test_audit_failure_rolls_back_the_grant(service, stub):
    """AC09-6：写审计失败导致整笔授权回滚；日志不含私人内容。"""
    org = setup_site(service, stub)
    version = version_of(service, org.alice_id)
    body = {"grants": [{"provider": "tencent", "market": "cn", "instruments": ["ALL"],
                        "actions": ["discover", "quote"], "effect": "allow", "basis_ref": "B1"}],
             "reason": "授权"}
    service.execute("CREATE FUNCTION atlas.test_audit_fail() RETURNS trigger LANGUAGE plpgsql AS $$"
                    " BEGIN RAISE EXCEPTION 'audit down'; END $$;"
                    " CREATE TRIGGER test_audit_fail BEFORE INSERT ON atlas.audit_log FOR EACH ROW"
                    " EXECUTE FUNCTION atlas.test_audit_fail()")
    try:
        failed = write(org.owner, "PUT", f"/api/v1/admin/members/{org.alice_id}/grants", body, version)
        assert failed.status_code == 500
        assert service.scalar("SELECT count(*) FROM atlas.grants WHERE member_id = %s AND revoked_at IS NULL",
                            (org.alice_id,)) == 0
        assert version_of(service, org.alice_id) == version
    finally:
        service.execute("DROP TRIGGER test_audit_fail ON atlas.audit_log; DROP FUNCTION atlas.test_audit_fail()")
    assert write(org.owner, "PUT", f"/api/v1/admin/members/{org.alice_id}/grants", body, version).status_code == 200
    entries = org.owner.get("/api/v1/admin/audit").json()["entries"]
    text = json.dumps(entries, ensure_ascii=False)
    assert entries and entries[0]["action"] == "grants.replace"
    for secret in (ALICE, "atlas_session", "price", "鸣志电器"):
        assert secret not in text


def test_managers_cannot_read_private_data_and_auditor_is_read_only(service, stub):
    """ISO-05、ISO-10：管理方看不到成员私人内容，站主不能停用自己，审计员只读。"""
    org = setup_site(service, stub)
    assert write(org.alice, "PATCH", "/api/v1/me/preferences", {"reverse_colors": True}, 0).status_code == 200
    listed = json.dumps(org.admin.get("/api/v1/admin/members").json(), ensure_ascii=False)
    for private in ("reverse_colors", "603728", "鸣志电器"):
        assert private not in listed
    assert org.admin.get("/api/v1/me/preferences").json() == {"revision": 0, "reverse_colors": False}
    self_suspend = write(org.owner, "PATCH", f"/api/v1/admin/members/{org.owner_id}",
                          {"status": "suspended", "reason": "x"}, version_of(service, org.owner_id))
    assert self_suspend.status_code == 403

    service.execute(
        "WITH u AS (INSERT INTO atlas.users (display_name, email) VALUES ('审计员', 'audit@example.test') RETURNING id)"
        " INSERT INTO atlas.identities (user_id, issuer, subject, email, email_verified)"
        " SELECT id, %s, 'auditor-sub', 'audit@example.test', true FROM u", (stub.issuer,))
    service.execute(
        "INSERT INTO atlas.memberships (site_id, user_id, role, status)"
        " SELECT %s, id, 'auditor', 'active' FROM atlas.users WHERE email = 'audit@example.test'",
        (service.site_id,))
    stub.identities["auditor"] = Identity("auditor-sub", "audit@example.test", "审计员")
    auditor = service.client()
    assert login(auditor, stub, "auditor").status_code == 200
    assert auditor.get("/api/v1/admin/audit").status_code == 200
    assert auditor.get("/api/v1/admin/members").status_code == 403
    assert write(auditor, "PATCH", f"/api/v1/admin/members/{org.alice_id}",
                 {"status": "suspended", "reason": "x"}, 1).status_code == 403
    assert org.alice.get("/api/v1/me").status_code == 200
