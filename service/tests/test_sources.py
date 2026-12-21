import pytest
from atlas_service.sources import Sources, normalize, now
from atlas_service.market import ProviderUnavailable
from .test_authz import org, grant, allow


def test_site_only(org):
    grant(org, org.alice_id, [allow(["ALL"], ["quote"])])
    org.service.execute("UPDATE atlas.site_licenses SET audience='personal'")
    assert (
        org.alice.get("/api/v1/quotes?instrument_id=i_xshg_603728").status_code == 403
    )
    assert not org.market.calls
    assert (
        org.owner.get("/api/v1/admin/status").json()["licenses"][0]["state"] == "未启用"
    )


def test_time_order_and_dispute():
    a = dict(t=100, end=200, o=10, l=9, h=12, c=11, v=1)
    b = {**a, "t": 200, "end": 300}
    assert normalize([b, a, a], 0.1, "1m", True)[1:] == ("ok", 0)
    assert normalize([a, {**b, "t": 201}], 0.1, "1m", True)[1:] == ("gap", 1)
    assert normalize([a, {**a, "c": 10}], 0.1, "1m", True)[1] == "disputed"


@pytest.mark.anyio
async def test_trade_clock_is_not_batch_or_mark():
    s = Sources()
    r = dict(provider="binance", market="perp", venue="Binance", kind="perpetual", quote_ccy="USDT")
    data = dict(t=now(), price="100.1", clock="trade", basis="last")

    async def fetch(*args):
        return data

    s.fetch = fetch
    assert (await s.read(r, "quote"))["quality"] == "snapshot"
    data["t"] -= 16000
    assert (await s.read(r, "quote"))["quality"] == "stale"
    data["basis"] = "mark"
    with pytest.raises(ProviderUnavailable):
        await s.read(r, "quote")
    assert s.report()[0]["samples"] == 3
