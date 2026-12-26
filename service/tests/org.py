"""v0.9 测试的组织结构：站主、管理员、两名成员、站点许可与品种目录。"""
from __future__ import annotations

from types import SimpleNamespace

from atlas_service import admin as admin_ops

from .helpers import csrf_of, login
from .oidc_stub import Identity

OWNER = "zhou.lan@example.test"
ADMIN = "gu.ning@example.test"
ALICE = "lin.an@example.test"
DAVE = "dave@example.test"
ALL_ACTIONS = ["discover", "watch", "quote", "bars", "depth", "derive", "store", "notify", "export"]


class MarketStub:
    def __init__(self):
        self.calls: list = []

    async def quotes(self, instruments):
        self.calls.append(("quotes", tuple(instruments)))
        return {i: {"price": 10.0, "t": 1} for i in instruments}

    async def bars(self, instrument, frame):
        self.calls.append(("bars", instrument, frame))
        return [{"t": 1, "o": 1.0, "h": 1.0, "l": 1.0, "c": 1.0, "v": 1.0}]

    async def depth(self, instrument):
        self.calls.append(("depth", instrument))
        return {"bids": [[9.9, 1.0]], "asks": [[10.1, 1.0]]}


def write(client, method, url, body=None, version=None):
    """带防跨站令牌发起管理请求；给出 version 时附带 If-Match。"""
    headers = {"X-CSRF-Token": csrf_of(client)}
    if version is not None:
        headers["If-Match"] = f'"{version}"'
    return client.request(method, url, json=body, headers=headers)


def member_id(service, email):
    return service.scalar("SELECT m.id FROM atlas.memberships m JOIN atlas.users u ON u.id = m.user_id"
                        " WHERE u.email = %s", (email,))


def version_of(service, member):
    return service.scalar("SELECT authz_version FROM atlas.memberships WHERE id = %s", (member,))


def invite(service, owner, email, role="member"):
    response = write(owner, "POST", "/api/v1/admin/invitations",
                    {"email": email, "role": role, "reason": "测试"})
    assert response.status_code == 201, response.text
    return response.json()["invite_url"].split("invite=")[1]


def setup_site(service, stub):
    """站主初始化后，通过管理接口邀请管理员与两名成员。"""
    stub.identities["dave"] = Identity("dave-sub", DAVE, "戴夫")
    service.execute(
        "INSERT INTO atlas.site_licenses (site_id, provider, market, actions, basis_ref)"
        " VALUES (%s, 'tencent', 'cn', %s, 'LIC-CN-1'), (%s, 'binance', 'perp', %s, 'LIC-PERP-1')",
        (service.site_id, ALL_ACTIONS, service.site_id, ALL_ACTIONS))
    service.execute("UPDATE atlas.site_licenses SET audience='site', verified_at=now(),valid_to=now()+interval '90 days'")
    service.execute(
        "INSERT INTO atlas.instruments (id, provider, market, kind, native_symbol, name, quote_ccy, tick) VALUES"
        " ('i_xshg_603728', 'tencent', 'cn', 'equity', '603728', '鸣志电器', 'CNY', 0.01),"
        " ('i_xshg_600519', 'tencent', 'cn', 'equity', '600519', '贵州茅台', 'CNY', 0.01),"
        " ('i_binance_BTCUSDT', 'binance', 'perp', 'perpetual', 'BTCUSDT', '比特币永续', 'USDT', 0.1)")
    with service.owner() as conn:
        token = admin_ops.bootstrap_owner_invite(conn, site_id=service.site_id, email=OWNER)
        conn.commit()
    owner = service.client()
    assert login(owner, stub, "carol", invite=token).status_code == 200
    admin = service.client()
    assert login(admin, stub, "bob", invite=invite(service, owner, ADMIN, "admin")).status_code == 200
    alice = service.client()
    assert login(alice, stub, "alice", invite=invite(service, owner, ALICE)).status_code == 200
    dave = service.client()
    assert login(dave, stub, "dave", invite=invite(service, owner, DAVE)).status_code == 200
    return SimpleNamespace(
        owner=owner, admin=admin, alice=alice, dave=dave, service=service,
        owner_id=member_id(service, OWNER), admin_id=member_id(service, ADMIN),
        alice_id=member_id(service, ALICE), dave_id=member_id(service, DAVE))
