from atlas_service.live import decode
from atlas_service.sources import now
import pytest


def test_frame_feed_validates_symbol_time_and_price():
    t = now()
    d = {"e": "aggTrade", "s": "BTCUSDT", "p": "22000", "T": t, "E": t}

    def packet():
        return decode({"data": d}, "BTCUSDT", "1m", 0.1)

    assert packet()["quote"]["basis"] == "last"
    d["s"] = "ETHUSDT"
    assert not packet()
    d.update(s="BTCUSDT", T=t - 20000)
    assert not packet()
    d.update(
        e="kline",
        k=dict(
            i="1m",
            s="BTCUSDT",
            t=t - 5000,
            T=t + 50000,
            x=False,
            o="11",
            h="12",
            l="9",
            c="10",
            v="1",
        ),
    )
    assert packet()["bar"]["closed"] is False
    d["k"]["i"] = "15m"
    assert packet() is None
