"""可复现的规模和盲盘对照。受控数据仅在隔离数据库和 HTTP 测试中使用。"""

import time
from concurrent.futures import ThreadPoolExecutor
import pytest
from .test_authz import org, grant, allow
from .test_browser import sign_in, playwright_api
from .org import invite, member_id
from .oidc_stub import Identity
from .helpers import login
from .test_watchlists import read, edit, group, A
from .test_research import setup


def test_ten_readers_with_two_hundred_instruments(org, stub):
    org.service.execute("""INSERT INTO atlas.instruments(id,provider,market,kind,native_symbol,name,quote_ccy,tick)
    SELECT 'qa-'||n,'tencent','cn','equity','qa-'||n,'QA','CNY',0.01 FROM generate_series(1,200) AS n""")
    clients = []
    for i in range(10):
        name = f"member{i}"
        email = f"{name}@example.test"
        stub.identities[name] = Identity(name, email, name)
        c = org.service.client()
        clients.append(c)
        assert (
            login(
                c, stub, name, invite=invite(org.service, org.owner, email)
            ).status_code
            == 200
        )
        grant(
            org, member_id(org.service, email), [allow(["ALL"], ["discover", "watch"])]
        )
        groups = [read(c)["groups"][0]["id"], group(c, name)]
        for k in range(4):
            edit(
                c,
                {
                    "op": "add",
                    "list_ids": [groups[k // 2]],
                    "instrument_ids": [
                        f"qa-{n}" for n in range(1 + 50 * k, 51 + 50 * k)
                    ],
                },
                rev=1 + k,
            )

    def measure(idx):
        start = time.perf_counter()
        data = read(clients[idx])
        ms = (time.perf_counter() - start) * 1000
        assert data["total"] == 200 and data["groups"][1]["name"] == f"member{idx}"
        return ms

    with ThreadPoolExecutor(max_workers=10) as pool:
        samples = sorted(t for _ in range(10) for t in pool.map(measure, range(10)))
    print(f"watchlist 10x200 / {len(samples)} reads P95 = {samples[94]:.1f}ms")
    assert len(samples) == 100


@pytest.mark.browser
@pytest.mark.anyio
async def test_blind_replay_100_pairs(org, stub):
    rows = setup(org)
    grant(org, org.alice_id, [allow([A], ["discover", "watch", "bars", "derive"])])
    home = read(org.alice)["groups"][0]["id"]
    edit(org.alice, {"op": "add", "list_ids": [home], "instrument_ids": [A]})
    async with playwright_api.async_playwright() as pw:
        browser = await pw.chromium.launch(args=["--no-sandbox"])
        try:
            ctx = await browser.new_context(viewport={"width": 390, "height": 844})
            p = await sign_in(ctx, org.service, stub, "alice")
            await p.goto(org.service.base_url + "/desk")
            await p.wait_for_selector("#plots svg")

            async def capture(at):
                length = await p.evaluate(
                    """async cutoff=>{
                    await openSymbol(S.current,['1m'],false,{cutoff});
                    if(!S.blind.digest || first().rows.some(r=>r.end>cutoff)) throw Error("cutoff")
                    return first().rows.length;
                }""",
                    at,
                )
                assert not await p.is_visible("#watch")
                return (
                    length,
                    await p.locator("body").inner_text(),
                    await p.locator("body").aria_snapshot(),
                    await p.screenshot(animations="disabled"),
                )

            for i in range(80, 180):
                at = rows[i]["end"]
                a = await capture(at)
                assert a[0] == i + 1
                backup = rows[i + 1]
                rows[i + 1] = {**backup, "h": 1e6, "c": 1e6, "v": 9999999}
                b = await capture(at)
                rows[i + 1] = backup
                for name, x, y in zip(
                    ["length", "text", "accessibility", "pixels"], a, b
                ):
                    assert x == y, f"future changed {name} at {i}"
        finally:
            await browser.close()
