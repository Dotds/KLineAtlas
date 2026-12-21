"""同一身份在两个站点拥有不同角色和自选。共用数据库与受控身份方。"""

from dataclasses import replace
from atlas_service import admin
from .test_authz import org, allow, grant
from .org import invite, write, ALL_ACTIONS
from .helpers import Service, free_port, login
from .oidc_stub import Identity
from .test_watchlists import read, edit, group, A


class Second(Service):
    @property
    def config(self):
        return replace(super().config, site_slug="other-site")


def test_site_boundary_and_role_matrix(org, stub):
    stub.identities["auditor"] = Identity("audit", "audit@example.test", "审计")
    auditor = org.service.client()
    token = invite(org.service, org.owner, "audit@example.test", "auditor")
    assert login(auditor, stub, "auditor", token).status_code == 200
    grant(org, org.alice_id, [allow([A], ALL_ACTIONS)])
    gid = group(org.alice, "甲站私有")
    edit(org.alice, {"op": "add", "list_ids": [gid], "instrument_ids": [A]})
    for actor in [org.owner, org.admin, org.dave]:
        assert read(actor)["total"] == 0
    assert auditor.get("/api/v1/me/watchlists").status_code == 403
    assert auditor.get("/api/v1/admin/members").status_code == 403
    assert auditor.get("/api/v1/admin/audit").status_code == 200
    assert write(auditor, "POST", "/api/v1/admin/invitations", {}).status_code == 403
    assert org.service.client().get("/api/v1/me/watchlists").status_code == 401
    with org.service.owner() as conn:
        site = admin.create_site(conn, "other-site", "乙站")["id"]
        token = admin.bootstrap_owner_invite(
            conn, site_id=site, email="lin.an@example.test"
        )
    second = Second(
        app_url=org.service.app_url,
        owner_url=org.service.owner_url,
        site_id=site,
        stub=stub,
        port=free_port(),
    )
    try:
        c = second.client()
        assert login(c, stub, "alice", token).status_code == 200
        assert c.get("/api/v1/me").json()["role"] == "owner"
        assert c.get("/api/v1/me/capabilities").json()["markets"] == []
        assert read(c)["total"] == 0
        edit(c, {"name": "错误站点"}, "/" + gid, "PATCH", expected=404)
        assert c.get(f"/api/v1/admin/members/{org.alice_id}/policy").status_code == 404
        group(c, "乙站私有")
        assert read(org.alice)["groups"][1]["name"] == "甲站私有"
        assert read(c)["groups"][1]["name"] == "乙站私有"
        assert org.alice.get("/api/v1/admin/members").status_code == 403
    finally:
        second.stop()
