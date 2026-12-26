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
    r = dict(
        provider="binance",
        market="perp",
        venue="Binance",
        kind="perpetual",
        quote_ccy="USDT",
    )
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


@pytest.mark.anyio
async def test_gateway_identity_clock_and_delayed_bars(monkeypatch):
    monkeypatch.setenv("ATLAS_STOCK_GATEWAY", "https://licensed.example.test")
    monkeypatch.setenv("ATLAS_STOCK_TOKEN", "controlled")
    source = Sources()
    r = dict(
        id="x1",
        provider="licensed",
        market="cn",
        native_symbol="600000",
        source_epoch="v1",
        venue="XSHG",
        kind="equity",
        quote_ccy="CNY",
        tick=0.01,
    )
    data = {
        "instrument_id": "x1",
        "clock": "batch",
        "basis": "last",
        "price": 10,
        "t": now(),
        "delay_ms": 60000,
    }

    async def get(url, params, headers):
        assert headers == {"Authorization": "Bearer controlled"}
        assert params["venue"] == "XSHG" and params["epoch"] == "v1"
        return data

    source.get = get
    try:
        assert (await source.read(r, "quote"))["quality"] == "delayed"
        data["clock"] = "book"
        with pytest.raises(ProviderUnavailable):
            await source.read(r, "quote")
        data.update(
            complete=True,
            bars=[dict(t=now() - 60000, end=now(), o=10, c=11, l=9, h=12)],
        )
        assert (await source.read(r, "bars"))["quality"] == "delayed"
        data.update(instrument_id="other")
        with pytest.raises(ProviderUnavailable):
            await source.read(r, "bars")
    finally:
        await source.close()


def test_catalogue_relisting_is_atomic(database, monkeypatch, tmp_path):
    import json, psycopg
    from atlas_service import catalogue
    from types import SimpleNamespace

    monkeypatch.setenv("ATLAS_OWNER_DATABASE_URL", database["owner_url"])
    monkeypatch.setenv("ATLAS_SITE_SLUG", "test-site")
    cfg = tmp_path / "catalogue.json"
    cfg.write_text(json.dumps({"binance": ["ABCUSDT"]}))
    x = dict(
        contractType="PERPETUAL",
        status="TRADING",
        symbol="ABCUSDT",
        quoteAsset="USDT",
        baseAsset="ABC",
        onboardDate=100,
        filters=[dict(filterType="PRICE_FILTER", tickSize="0.01")],
    )
    response = SimpleNamespace(
        raise_for_status=lambda: None, json=lambda: {"symbols": [x]}
    )
    monkeypatch.setattr(catalogue.http, "get", lambda *a, **kw: response)
    catalogue.main(cfg)
    catalogue.main(cfg)
    x["onboardDate"] = 202
    catalogue.main(cfg)
    x["onboardDate"] = 100
    with pytest.raises(ValueError):
        catalogue.main(cfg)
    with psycopg.connect(database["owner_url"]) as db:
        assert db.execute(
            "SELECT id,status,listing_epoch FROM atlas.instruments ORDER BY listing_epoch"
        ).fetchall() == [
            ("binance.ABCUSDT.100", "delisted", 1),
            ("binance.ABCUSDT.202", "active", 2),
        ]
