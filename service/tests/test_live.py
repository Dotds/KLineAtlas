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


from .test_authz import org, grant, allow
from .org import ALL_ACTIONS


def test_revoke_connected_stream(org, monkeypatch):
    import asyncio, json, threading
    from atlas_service import live
    from concurrent.futures import ThreadPoolExecutor

    symbol = "BTCUSDT"
    grant(
        org,
        org.alice_id,
        [dict(allow(["ALL"], ALL_ACTIONS), provider="binance", market="perp")],
    )
    first = threading.Event()
    resume = threading.Event()

    class Stream:
        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            pass

        async def recv(self):
            if first.is_set():
                await asyncio.to_thread(resume.wait, 4)
            await asyncio.sleep(0.12)
            return json.dumps(
                {
                    "data": {
                        "s": symbol,
                        "e": "aggTrade",
                        "T": now(),
                        "E": now(),
                        "p": "204.5",
                    }
                }
            )

    monkeypatch.setattr(live, "connect", lambda *a, **kw: Stream())

    async def directory_entry(r):
        pass

    org.market.directory_entry = directory_entry

    def listen():
        messages = []
        with org.alice.stream(
            "GET", "/api/v1/live?instrument_id=i_binance_BTCUSDT&frame=1m"
        ) as res:
            assert res.status_code == 200
            for line in res.iter_lines():
                if line.startswith("data:"):
                    messages.append(json.loads(line[5:]))
                    first.set()
                    if len(messages) > 1:
                        break
        return messages

    with ThreadPoolExecutor(1) as executor:
        job = executor.submit(listen)
        try:
            assert first.wait(4)
            grant(org, org.alice_id, [])
        finally:
            resume.set()
        result = job.result(timeout=6)
        assert len(result) == 1 and result[0]["quote"]["price"] == 204.5
