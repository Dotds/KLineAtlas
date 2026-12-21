"""R09-2、R09-3、R09-4 · AC09-2、AC09-3、AC09-4 · ISO-06、ISO-13。"""
import pytest

from .helpers import Service, free_port
from .org import MarketStub, setup_site, version_of, write

CN = {"provider": "tencent", "market": "cn"}


def allow(instruments, actions):
    return {**CN, "instruments": instruments, "actions": actions, "effect": "allow", "basis_ref": "B1"}


def grant(org, member, grants):
    version = version_of(org.service, member)
    response = write(org.owner, "PUT", f"/api/v1/admin/members/{member}/grants",
                     {"grants": grants, "reason": "授权"}, version)
    assert response.status_code == 200, response.text
    return response.json()["authz_version"]


@pytest.fixture
def org(database, stub):
    market = MarketStub()
    service = Service(app_url=database["app_url"], owner_url=database["owner_url"],
                      site_id=database["site_id"], stub=stub, port=free_port(), market=market)
    try:
        org = setup_site(service, stub)
        org.market = market
        yield org
    finally:
        service.stop()


def test_quote_only_grant_allows_quotes_but_not_history_or_depth(org):
    """AC09-2：只给沪深报价与发现权，可查价但不能看历史、加入自选或打开盘口。"""
    grant(org, org.alice_id, [allow(["ALL"], ["discover", "quote"])])
    caps = org.alice.get("/api/v1/me/capabilities").json()
    assert caps["markets"] == [{"provider": "tencent", "market": "cn", "actions": ["discover", "quote"],
                               "instruments": "ALL", "denied": []}]
    assert org.alice.get("/api/v1/quotes", params={"instrument_id": "i_xshg_603728"}).status_code == 200
    assert org.alice.get("/api/v1/bars", params={"instrument_id": "i_xshg_603728"}).status_code == 403
    assert org.alice.get("/api/v1/depth", params={"instrument_id": "i_xshg_603728"}).status_code == 403
    assert org.market.calls == [("quotes", ("i_xshg_603728",))]


def test_instrument_scope_is_private_to_each_member(org):
    """AC09-3：同有沪深范围，各限一个品种；互搜不返回对方代码和匹配数量。"""
    grant(org, org.alice_id, [allow(["i_xshg_603728"], ["discover", "quote"])])
    grant(org, org.dave_id, [allow(["i_xshg_600519"], ["discover", "quote"])])
    mine = org.alice.get("/api/v1/instruments", params={"q": "603728"}).json()
    assert [item["id"] for item in mine["items"]] == ["i_xshg_603728"]
    assert org.alice.get("/api/v1/instruments", params={"q": "600519"}).json() == {"items": [], "next_cursor": None}
    assert org.dave.get("/api/v1/instruments", params={"q": "603728"}).json()["items"] == []
    assert org.alice.get("/api/v1/quotes", params={"instrument_id": "i_binance_BTCUSDT"}).status_code == 403
    assert org.market.calls == []


def test_revocation_takes_effect_on_the_next_request(org):
    """AC09-4（接口层）：撤销后不再请求来源，也不补发；重新授权后才重新取数。"""
    version = grant(org, org.alice_id, [allow(["ALL"], ["discover", "quote"])])
    assert org.alice.get("/api/v1/quotes", params={"instrument_id": "i_xshg_603728"}).status_code == 200
    calls = len(org.market.calls)
    revoked = grant(org, org.alice_id, [])
    assert revoked == version + 1
    denied = org.alice.get("/api/v1/quotes", params={"instrument_id": "i_xshg_603728"})
    assert denied.status_code == 403 and denied.json()["details"]["authz_version"] == revoked
    assert len(org.market.calls) == calls
    grant(org, org.alice_id, [allow(["ALL"], ["discover", "quote"])])
    assert org.alice.get("/api/v1/quotes", params={"instrument_id": "i_xshg_603728"}).status_code == 200
    assert len(org.market.calls) == calls + 1


def test_site_license_deny_and_expiry_bound_the_grants(org):
    org.service.execute("UPDATE atlas.site_licenses SET actions = %s WHERE market = 'cn'",
                        (["discover", "quote"],))
    grant(org, org.alice_id, [
        allow(["ALL"], ["discover", "quote", "bars"]),
        {**CN, "instruments": ["i_xshg_600519"], "actions": ["discover"], "effect": "deny", "basis_ref": "D1"}])
    caps = org.alice.get("/api/v1/me/capabilities").json()["markets"][0]
    assert caps["actions"] == ["discover", "quote"] and caps["instruments"] == "ALL"
    assert caps["denied"] == [{"instrument": "i_xshg_600519", "actions": ["discover"]}]
    assert org.alice.get("/api/v1/bars", params={"instrument_id": "i_xshg_603728"}).status_code == 403
    assert org.alice.get("/api/v1/instruments", params={"q": "600519"}).json()["items"] == []
    org.service.execute("UPDATE atlas.grants SET valid_from = now() - interval '2 hours',"
                        " valid_to = now() - interval '1 minute' WHERE effect = 'allow'")
    assert org.alice.get("/api/v1/me/capabilities").json()["markets"] == []
    assert org.alice.get("/api/v1/quotes", params={"instrument_id": "i_xshg_603728"}).status_code == 403


def test_member_without_grants_sees_nothing(org):
    """ISO-06：没有授权的成员搜不到、查不到，也不连接来源。"""
    assert org.dave.get("/api/v1/me/capabilities").json()["markets"] == []
    assert org.dave.get("/api/v1/instruments", params={"q": "BTC"}).json()["items"] == []
    assert org.dave.get("/api/v1/quotes", params={"instrument_id": "i_xshg_603728"}).status_code == 403
    assert org.market.calls == []


def test_authorization_outage_denies_data_requests(org):
    """ISO-13：权限数据读不到时拒绝数据请求，不连接来源。"""
    grant(org, org.alice_id, [allow(["ALL"], ["discover", "quote"])])
    org.service.execute("REVOKE SELECT ON atlas.grants FROM atlas_app")
    try:
        denied = org.alice.get("/api/v1/quotes", params={"instrument_id": "i_xshg_603728"})
        assert denied.status_code == 503 and denied.json()["code"] == "authz_unavailable"
        assert org.market.calls == []
    finally:
        org.service.execute("GRANT SELECT ON atlas.grants TO atlas_app")
