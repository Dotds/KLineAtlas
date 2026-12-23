"""真实浏览器和隔离行情夹具。生产路由不加载测试数据。"""

import os, time, math
import pytest
from .test_authz import org, grant, allow
from .org import ALL_ACTIONS
from .test_browser import playwright_api, sign_in
from .test_watchlists import A


@pytest.mark.browser
@pytest.mark.anyio
async def test_mobile_workspace(org, stub):
    grant(org, org.alice_id, [allow([A], ALL_ACTIONS)])

    async def data(r, action, frame, before):
        now = int(time.time() * 1000)
        if action == "quote":
            return {"price": 22.02, "clock": "trade", "quality": "snapshot", "t": now}
        end = before or now // 60000 * 60000
        rows = []
        for i in range(200):
            v = 22 + math.sin(i * 0.15) * 0.65 + math.cos(i * 0.29) * 0.25
            rows.append(
                dict(
                    t=end - (200 - i) * 60000,
                    end=end - (199 - i) * 60000,
                    o=v + 0.10 * math.sin(i),
                    h=v + 0.17,
                    l=v - 0.14,
                    c=v,
                    v=10000 + i * 7,
                    closed=True,
                )
            )
        return {"bars": rows, "quality": "ok"}

    org.market.read = data
    async with playwright_api.async_playwright() as pw:
        browser = await pw.chromium.launch(args=["--no-sandbox"])
        errors = []
        try:
            ctx = await browser.new_context(viewport={"width": 390, "height": 844})
            p = await sign_in(ctx, org.service, stub, "alice")
            p.on("pageerror", lambda e: errors.append(str(e)))
            p.set_default_timeout(4500)
            await p.goto(org.service.base_url + "/desk")
            await p.wait_for_selector("#group option", state="attached")
            await p.click("#groups")
            await p.fill("#name", "芯片")
            await p.click("#create")
            await p.wait_for_selector("#panel", state="hidden")
            await p.click("#add")
            await p.wait_for_selector("#found input")
            await p.check("#found input")
            await p.get_by_text("预览添加", exact=True).click()
            await p.get_by_text("确认添加", exact=True).click()
            await p.wait_for_selector(".stock")
            await p.fill("#filter", "NO-MATCH")
            assert await p.is_visible("#noMatch")
            await p.click("#clearFilter")
            await p.click(".stock")
            await p.wait_for_selector("#plots svg")
            for w, h in [(390, 844), (360, 800), (1280, 720), (1440, 900)]:
                await p.set_viewport_size({"width": w, "height": h})
                await p.wait_for_timeout(180)
                assert await p.evaluate(
                    "document.documentElement.scrollWidth <= innerWidth"
                )
                if w < 600:
                    assert (await p.locator("#plots").bounding_box())[
                        "height"
                    ] >= h * 0.6 - 1
                if os.getenv("QA_SHOTS"):
                    await p.screenshot(
                        path=os.path.join(os.environ["QA_SHOTS"], str(w) + ".png")
                    )
            await p.click('#evidence [data-side="h"]')
            assert await p.input_value("#instrument") == A
            assert await p.input_value("#mode") == "up_price"
            assert await p.input_value("#tf") == "15m"
            assert float(await p.input_value("#target")) == 22.87
            await p.click("#close")
            await p.focus("#plots")
            await p.keyboard.press("ArrowLeft")
            assert not await p.locator("#evidence [data-side]").count()
            await p.keyboard.press("Escape")
            await p.set_viewport_size({"width": 360, "height": 800})
            await p.get_by_text("解读", exact=True).click()
            await p.click('#content [data-side="l"]')
            assert await p.input_value("#mode") == "down_price"
            assert float(await p.input_value("#target")) == 21.13
            assert not await p.locator("#rules .cell").count()
            await p.get_by_text("保存提醒", exact=True).click()
            await p.wait_for_selector("#rules .cell")
            await p.click("#close")
            await p.set_viewport_size({"width": 1440, "height": 900})
            await p.get_by_text("联动", exact=True).click()
            await p.check('[value="1h"]')
            await p.get_by_text("保存到本设备类型").click()
            await p.wait_for_selector("#plots>div:nth-child(2) svg")
            await p.focus("#plots")
            await p.keyboard.press("ArrowLeft")
            await p.get_by_text("盲盘", exact=True).click()
            await p.get_by_text("开始", exact=True).click()
            await p.wait_for_selector("#plots svg")
            assert not await p.is_visible("#watch")
            assert not await p.get_by_text("信号复盘", exact=True).count()
            assert not await p.locator(
                ".cf-entry, #cfLayer, .rd-entry, #radarScreen"
            ).count()
            assert not await p.is_visible("#cfBrief")
            assert not await p.locator("#evidence [data-side]").count()
            await p.get_by_text("锁定判断").click()
            await p.fill("#thought", "研究记录")
            await p.fill("#against", "失效条件")
            await p.get_by_text("锁定原稿", exact=True).click()
            await p.wait_for_selector("#panel", state="hidden")
            await p.get_by_text("退出回放", exact=True).click()
            await p.get_by_text("复盘", exact=True).click()
            await p.wait_for_selector("#notes .card")
            await p.click("#close")
            grant(org, org.alice_id, [])
            await p.wait_for_selector("#active", state="hidden", timeout=5100)
            assert not errors
        except Exception:
            print("errors", errors)
            print("body", (await p.locator("body").inner_text())[:460])
            raise
        finally:
            await browser.close()


@pytest.mark.browser
@pytest.mark.anyio
async def test_manage_and_private_panels(org, stub):
    from .test_watchlists import edit, read
    from .test_research import setup

    setup(org)
    c = org.alice
    g = read(c)["groups"][0]["id"]
    edit(c, {"op": "add", "list_ids": [g], "instrument_ids": [A]})
    async with playwright_api.async_playwright() as pw:
        browser = await pw.chromium.launch(args=["--no-sandbox"])
        errors = []
        try:
            admin = await sign_in(
                await browser.new_context(), org.service, stub, "carol"
            )
            admin.on("pageerror", lambda e: errors.append(str(e)))
            admin.set_default_timeout(4500)
            await admin.goto(org.service.base_url + "/desk")
            await admin.get_by_text("管理", exact=True).click()
            await admin.wait_for_selector("#members .cell")
            assert "林安私有" not in await admin.content()
            await (
                admin.locator("#members .cell")
                .filter(has_text="林安")
                .get_by_text("授权", exact=True)
                .click()
            )
            await admin.wait_for_selector("#rules .cell")
            await admin.click("#close")
            p = await sign_in(await browser.new_context(), org.service, stub, "alice")
            p.on("pageerror", lambda e: errors.append(str(e)))
            p.set_default_timeout(4500)
            await p.goto(org.service.base_url + "/desk")
            await p.wait_for_selector("#plots svg")

            async def button(label):
                await p.get_by_role("button", name=label, exact=True).click()

            await button("画线")
            await button("水平线")
            p.on("dialog", lambda d: d.accept())
            await p.locator("#plots").click(position={"x": 120, "y": 150})
            await p.wait_for_selector("#plots .overlay line", state="attached")
            await button("画线")
            await button("撤销上一步")
            await p.wait_for_selector("#plots .overlay line", state="detached")
            await button("指标")
            await p.fill("#paramfast", "35")
            await button("应用")
            await p.wait_for_selector("#warning")
            await button("恢复默认")
            await button("档案")
            await button("核对并归档")
            await p.wait_for_selector("#log")
            await p.click("#close")
            await button("筛选")
            await button("开始扫描")
            await p.wait_for_selector("#results .card")
            await p.click("#close")
            await button("提醒")
            await p.fill("#target", "10.00")
            await button("保存提醒")
            await p.wait_for_selector("#rules .cell")
            assert not errors
        finally:
            await browser.close()


@pytest.mark.browser
@pytest.mark.anyio
async def test_signal_review(org, stub):
    from .test_research import setup
    from .test_watchlists import edit, read

    rows = setup(org)
    for i, row in enumerate(rows):
        v = 100 + math.sin(i * 0.3) * 2 if i < 171 else (108 if i < 176 else 93)
        row.update(o=v, h=v + 1, l=v - 1, c=v, v=60 if i == 171 else 10)
    home = read(org.alice)["groups"][0]["id"]
    edit(org.alice, {"op": "add", "list_ids": [home], "instrument_ids": [A]})
    async with playwright_api.async_playwright() as pw:
        browser = await pw.chromium.launch(args=["--no-sandbox"])
        try:
            ctx = await browser.new_context(viewport={"width": 360, "height": 800})
            p = await sign_in(ctx, org.service, stub, "alice")
            p.set_default_timeout(5500)
            errors = []
            p.on("pageerror", lambda e: errors.append(str(e)))
            await p.goto(org.service.base_url + "/desk")
            await p.wait_for_selector("#plots svg")
            await p.click(".review-entry")
            await p.select_option("#reviewSide", "up")
            await p.check("#reviewVolume")
            await p.wait_for_selector("#reviewList article")
            assert "0.0%" in await p.inner_text("#reviewStats")
            assert "第 5 根失效" in await p.inner_text("#reviewList")
            assert await p.locator("#panel").evaluate(
                "el=>el.scrollWidth <= el.clientWidth + 1"
            )
            await p.select_option("#reviewState", "held")
            assert "0.0%" in await p.inner_text("#reviewStats")
            assert not await p.locator("#reviewList article").count()
            await p.select_option("#reviewState", "all")
            await p.locator("#reviewList .review-action").first.click()
            await p.wait_for_selector("#reviewPlot svg")
            assert "确认柱" in await p.inner_text("#reviewStep")
            assert "已失效" not in await p.inner_text("#reviewStep")
            await p.get_by_text("下一根", exact=True).click()
            assert "第 1 / 10 根" in await p.inner_text("#reviewStep")
            await p.locator("#reviewRange").press("End")
            assert "第 5 根已失效" in await p.inner_text("#reviewStep")
            await p.get_by_text("返回明细", exact=True).click()
            assert await p.is_checked("#reviewVolume")
            assert await p.input_value("#reviewSide") == "up"
            await p.click("#close")
            await p.set_viewport_size({"width": 1280, "height": 840})
            await p.get_by_text("档案", exact=True).click()
            await p.get_by_text("核对并归档", exact=True).click()
            await p.locator(".archive-review button").first.click()
            await p.wait_for_selector("#reviewPlot svg")
            assert "档案 v1" in await p.inner_text("#reviewScreen")
            grant(org, org.alice_id, [])
            await p.wait_for_selector("#panel", state="hidden")
            await p.wait_for_selector("#reviewScreen", state="detached")
            assert not errors
        finally:
            await browser.close()


@pytest.mark.browser
@pytest.mark.anyio
async def test_confluence(org, stub):
    from .test_watchlists import edit, read

    grant(org, org.alice_id, [allow([A], ALL_ACTIONS)])
    home = read(org.alice)["groups"][0]["id"]
    edit(org.alice, {"op": "add", "list_ids": [home], "instrument_ids": [A]})
    gap = False
    seen = []

    async def data(r, action, frame, before):
        now = int(time.time() * 1000)
        if action == "quote":
            return {"price": 100, "clock": "trade", "quality": "snapshot", "t": now}
        step = {"15m": 900000, "1h": 3600000, "4h": 14400000}[frame]
        end = (before or now) // step * step
        seen.append((frame, before))
        rows = []
        for i in range(210):
            v = 100 + math.sin(i * 0.3) * 2
            rows.append(
                dict(
                    t=end - (210 - i) * step,
                    end=end - (209 - i) * step,
                    o=v,
                    h=v + 1,
                    l=v - 1,
                    c=v,
                    v=10,
                    closed=True,
                )
            )
        return {"bars": rows, "quality": "gap" if gap and frame == "4h" else "ok"}

    org.market.read = data
    async with playwright_api.async_playwright() as pw:
        browser = await pw.chromium.launch(args=["--no-sandbox"])
        try:
            ctx = await browser.new_context(viewport={"width": 360, "height": 800})
            p = await sign_in(ctx, org.service, stub, "alice")
            p.set_default_timeout(6000)
            errors = []
            p.on("pageerror", lambda e: errors.append(str(e)))
            await p.goto(org.service.base_url + "/desk")
            await p.wait_for_selector("#plots svg")
            await p.click(".cf-entry")
            await p.wait_for_selector(".cf-band")
            assert "3周期支撑" in await p.inner_text("#cfBands")
            assert "3周期压力" in await p.inner_text("#cfBands")
            assert await p.locator("#panel").evaluate(
                "el=>el.scrollWidth <= el.clientWidth + 1"
            )
            assert 0 < await p.locator("#cfLayer g").count() <= 2
            await p.get_by_text("隐藏共振带", exact=True).click()
            assert not await p.locator("#cfLayer").count()
            await p.get_by_text("显示共振带", exact=True).click()
            await p.locator(".cf-members button").first.click()
            await p.wait_for_selector("#cfChart svg")
            assert await p.locator(".cf-touch").count() == 2
            assert "重合于" in await p.inner_text("#cfScreen")
            assert not await p.locator("#cfChart [data-kind=event]").count()
            assert await p.locator("#cfChart svg circle[r='10']").count() == 2
            await p.get_by_text("返回共振", exact=True).click()
            await p.locator(".cf-cell").first.click()
            await p.wait_for_selector("#cfChart svg")
            assert await p.locator("#panel").evaluate(
                "el=>el.scrollWidth <= el.clientWidth + 1"
            )
            await p.get_by_text("返回看盘", exact=True).click()
            await p.focus("#plots")
            await p.keyboard.press("ArrowLeft")
            await p.click(".cf-entry")
            await p.wait_for_selector("#cfBands .cf-band")
            assert "历史截止" in await p.inner_text("#cfScreen")
            assert len({f for f, t in seen if t}) == 3
            assert len({t for _, t in seen if t}) == 1
            gap = True
            await p.get_by_text("重新核对", exact=True).click()
            await p.wait_for_selector(".cf-status")
            assert "共振标注已暂停" in await p.inner_text("#cfScreen")
            assert not await p.locator("#cfLayer, .cf-band").count()
            gap = False
            await p.get_by_text("重新核对", exact=True).click()
            await p.wait_for_selector(".cf-band")
            await p.locator(".cf-cell").first.click()
            await p.wait_for_selector("#cfChart svg")
            grant(org, org.alice_id, [])
            await p.wait_for_selector("#panel", state="hidden")
            await p.wait_for_selector("#cfScreen", state="detached")
            assert not await p.locator("#cfLayer").count()
            assert not await p.is_visible("#cfBrief")
            assert not errors
        finally:
            await browser.close()


@pytest.mark.browser
@pytest.mark.anyio
async def test_confluence_late_reply_after_switch(org, stub):
    import asyncio
    from .test_watchlists import B, edit, read

    grant(org, org.alice_id, [allow([A, B], ALL_ACTIONS)])
    home = read(org.alice)["groups"][0]["id"]
    edit(org.alice, {"op": "add", "list_ids": [home], "instrument_ids": [A, B]})

    async def data(r, action, frame, before):
        now = int(time.time() * 1000)
        price = 100 if r["id"] == A else 300
        if action == "quote":
            return {"price": price, "clock": "trade", "quality": "snapshot", "t": now}
        step = {"15m": 900000, "1h": 3600000, "4h": 14400000}[frame]
        end = now // step * step
        rows = [
            dict(
                t=end - (180 - i) * step,
                end=end - (179 - i) * step,
                o=price,
                h=price + 1,
                l=price - 1,
                c=price,
                v=25,
                closed=True,
            )
            for i in range(180)
        ]
        return {"bars": rows, "quality": "ok"}

    org.market.read = data
    async with playwright_api.async_playwright() as pw:
        browser = await pw.chromium.launch(args=["--no-sandbox"])
        pause = asyncio.Event()
        waiting = asyncio.Event()
        released = asyncio.Event()
        errors = []
        try:
            p = await sign_in(await browser.new_context(), org.service, stub, "alice")
            p.set_default_timeout(6000)
            p.on("pageerror", lambda e: errors.append(str(e)))

            async def delay(route):
                response = await route.fetch()
                waiting.set()
                await pause.wait()
                await route.fulfill(response=response)
                released.set()

            await p.route("**/bars?instrument_id=*&frame=4h", delay, times=1)
            await p.goto(org.service.base_url + "/desk")
            await asyncio.wait_for(waiting.wait(), timeout=6)
            old = await p.inner_text("#symbol")
            other = B if "603728" in old else A
            await p.click(f'.stock[data-instrument="{other}"]')
            await p.wait_for_selector("#plots svg")
            await p.click(".cf-entry")
            await p.wait_for_selector(".cf-summary")
            expected = "300" if other == B else "100"
            assert await p.locator(".cf-summary strong").first.inner_text() == expected
            assert "没有同向重合" in await p.inner_text("#cfScreen")
            pause.set()
            await asyncio.wait_for(released.wait(), timeout=6)
            await p.wait_for_load_state("domcontentloaded")
            await p.get_by_text("返回看盘", exact=True).click()
            await p.click("#cfBrief")
            assert await p.locator(".cf-summary strong").first.inner_text() == expected
            assert other.split("_")[-1] in await p.inner_text("#cfScreen")
            assert not errors
        finally:
            pause.set()
            await browser.close()


@pytest.mark.browser
@pytest.mark.anyio
async def test_watch_radar_tracking_drafts_and_revocation(org, stub):
    from .test_watchlists import B, edit, read

    grant(org, org.alice_id, [allow([A, B], ALL_ACTIONS)])
    home = read(org.alice)["groups"][0]["id"]
    edit(org.alice, {"op": "add", "list_ids": [home], "instrument_ids": [A, B]})
    phase = "start"
    cut = int(time.time() * 1000) // 900000 * 900000

    async def data(r, action, frame, before):
        if action == "quote":
            return dict(
                price=100, t=int(time.time() * 1000), clock="trade", quality="snapshot"
            )
        step = {"15m": 900000, "1h": 3600000, "4h": 14400000}[frame]
        end = cut // step * step
        if frame == "15m" and phase == "start":
            end -= step
        rows = []
        for i in range(210):
            v = 100 + math.sin(i * 0.3) * 2
            if frame == "15m" and phase != "start" and i == 209:
                v = 112
            rows.append(
                dict(
                    t=end - (210 - i) * step,
                    end=end - (209 - i) * step,
                    o=v,
                    c=v,
                    h=v + 1,
                    l=v - 1,
                    v=10,
                    closed=True,
                )
            )
        gap = frame == "4h" and (phase == "gap" or r["id"] == B)
        return dict(bars=rows, quality="gap" if gap else "ok")

    org.market.read = data
    async with playwright_api.async_playwright() as pw:
        browser = await pw.chromium.launch(args=["--no-sandbox"])
        try:
            p = await sign_in(
                await browser.new_context(viewport={"width": 360, "height": 800}),
                org.service,
                stub,
                "alice",
            )
            p.set_default_timeout(7000)
            errors = []
            p.on("pageerror", lambda e: errors.append(str(e)))
            await p.goto(org.service.base_url + "/desk")
            await p.wait_for_selector("#plots svg")

            async def button(label):
                await p.get_by_role("button", name=label, exact=True).click()

            await button("筛选")
            await (
                p.locator("#panel")
                .get_by_role("button", name="共振雷达", exact=True)
                .click()
            )
            await button("开启跟踪")
            await p.wait_for_selector(".rd-row")
            assert "跟踪中" in await p.inner_text("#rdStatus")
            assert await p.locator(".rd-row").count() == 2
            assert not await p.inner_text("#rdUpdates")
            await button("三周期")
            assert "3周期" in await p.inner_text("#rdList")
            assert await p.locator(".rd-row").count() == 1
            await button("待核")
            assert "600519" in await p.inner_text("#rdList")
            await button("全部")
            phase = "gap"
            await button("重新扫描")
            await p.wait_for_selector(".rd-row")
            assert not await p.inner_text("#rdUpdates")
            phase = "recover"
            await button("重新扫描")
            await p.wait_for_selector("#rdUpdates p")
            assert "603728" in await p.inner_text("#rdUpdates")
            assert "减弱" in await p.inner_text("#rdUpdates")
            await button("重新扫描")
            await p.wait_for_selector(".rd-row")
            assert await p.locator("#rdUpdates p").count() == 1
            await button("有变化")
            await p.locator(".rd-row summary").first.click()
            assert "压力减弱" in await p.inner_text("#rdList")
            assert await p.locator("#panel").evaluate(
                "el=>el.scrollWidth<=el.clientWidth+1"
            )
            await button("设支撑提醒")
            await p.wait_for_selector("#target")
            assert await p.input_value("#instrument") == A
            assert await p.input_value("#mode") == "down_price"
            assert 96 < float(await p.input_value("#target")) < 100
            assert not await p.locator("#rules .cell").count()
            await p.click("#close")
            await p.click(".rd-entry")
            await p.select_option("#rdWindow", "1")
            await button("扫描自选")
            await p.wait_for_selector(".rd-row")
            await p.locator(".rd-row").first.locator("summary").click()
            await p.locator(".rd-row").first.get_by_text("查看 K 线").click()
            await p.wait_for_selector("#panel", state="hidden")
            await p.wait_for_selector("#plots svg")
            assert "603728" in await p.inner_text("#symbol")
            await p.click(".rd-entry")
            await button("开启跟踪")
            await p.wait_for_selector(".rd-row")
            grant(org, org.alice_id, [])
            await p.wait_for_selector("#radarScreen", state="detached")
            assert not await p.locator("#rdList, #rdUpdates").count()
            assert not errors
        finally:
            await browser.close()


@pytest.mark.browser
@pytest.mark.anyio
async def test_radar_cancellation_and_scope(org, stub):
    import asyncio
    from .test_research import setup
    from .test_watchlists import B, edit, read

    setup(org)
    grant(
        org,
        org.alice_id,
        [allow([A], ALL_ACTIONS), allow([B], ["discover", "watch", "bars"])],
    )
    home = read(org.alice)["groups"][0]["id"]
    edit(org.alice, {"op": "add", "list_ids": [home], "instrument_ids": [A, B]})
    async with playwright_api.async_playwright() as pw:
        browser = await pw.chromium.launch(args=["--no-sandbox"])
        hold, waiting, released = asyncio.Event(), asyncio.Event(), asyncio.Event()
        blocked = []
        try:
            p = await sign_in(await browser.new_context(), org.service, stub, "alice")
            p.set_default_timeout(6000)
            await p.goto(org.service.base_url + "/desk")
            await p.wait_for_selector("#plots svg")
            await p.click(".rd-entry")

            async def delay(route):
                if B in route.request.url:
                    blocked.append(route.request.url)
                resp = await route.fetch()
                if "frame=4h" in route.request.url and not waiting.is_set():
                    waiting.set()
                    await hold.wait()
                    await route.fulfill(response=resp)
                    released.set()
                else:
                    await route.fulfill(response=resp)

            await p.route("**/bars?*", delay)
            await p.get_by_text("扫描自选", exact=True).click()
            await asyncio.wait_for(waiting.wait(), timeout=6)
            await p.get_by_text("停止扫描", exact=True).click()
            hold.set()
            await asyncio.wait_for(released.wait(), timeout=6)
            assert "已停止" in await p.inner_text("#rdStatus")
            await p.select_option("#rdWindow", "16")
            await p.get_by_text("扫描自选", exact=True).click()
            await p.wait_for_selector(".rd-row")
            assert "无历史或分析权限" in await p.inner_text("#rdList")
            assert not blocked
            await p.click("#close")
            await p.wait_for_selector("#radarScreen", state="detached")
        finally:
            hold.set()
            await browser.close()


@pytest.mark.browser
@pytest.mark.anyio
async def test_mobile_subscription_evidence(org, stub, monkeypatch):
    import asyncio
    from .test_subscription import BTC, E, PATH, fixture, permit
    from .test_watchlists import edit, read
    from atlas_service import alerts
    from atlas_service.db import create_pool

    permit(org)
    home = read(org.alice)["groups"][0]["id"]
    edit(org.alice, {"op": "add", "list_ids": [home], "instrument_ids": [BTC]})
    clock = E + 10000

    revision = False
    missing = False

    async def no_stream(row):
        raise alerts.ProviderUnavailable("REST only in this test")

    org.market.directory_entry = no_stream

    async def data(r, action, frame, before):
        now = int(time.time() * 1000)
        if action == "quote":
            return dict(price=100, t=now, clock="trade", quality="snapshot")
        if before in (E, E + alerts.SPAN):
            pack = fixture(frame, before)
            if frame == "15m" and before > E and revision:
                pack["bars"][5]["v"] += 1
            if frame == "4h" and missing:
                pack["quality"] = "gap"
            return pack
        step = {"15m": 900000, "1h": 3600000, "4h": 14400000}[frame]
        offset = (before or now) // step * step - E
        out = fixture(frame, E)
        for bar in out["bars"]:
            bar["t"] += offset
            bar["end"] += offset
        return out

    org.market.read = data
    async with playwright_api.async_playwright() as pw:
        browser = await pw.chromium.launch(args=["--no-sandbox"])
        try:
            p = await sign_in(
                await browser.new_context(viewport={"width": 360, "height": 780}),
                org.service,
                stub,
                "alice",
            )
            p.set_default_timeout(7000)
            errors = []
            p.on("pageerror", lambda e: errors.append(str(e)))
            await p.goto(org.service.base_url + "/desk")
            await p.wait_for_selector("#plots svg")

            async def button(label):
                await p.get_by_role("button", name=label, exact=True).click()

            await button("筛选")
            await (
                p.locator("#panel")
                .get_by_role("button", name="共振雷达", exact=True)
                .click()
            )
            await button("扫描自选")
            await p.locator(".rd-row summary").first.click()
            await button("订阅共振")
            await p.wait_for_selector("#subFields")
            assert await p.input_value("#instrument") == BTC
            assert not await p.is_visible("#target")
            assert await p.is_disabled("#tf")
            assert not org.alice.get(PATH).json()["rules"]
            await p.select_option("#mode", "up_price")
            assert await p.is_visible("#target")
            await p.select_option("#mode", "confluence")
            await p.select_option("#subSide", "h")
            await p.select_option("#subChange", "loss")
            await button("保存提醒")
            await p.wait_for_selector("#rules .cell")
            assert "仅压力 · 减弱" in await p.inner_text("#rules")
            await button("暂停")
            await button("恢复")
            await p.wait_for_selector("#rules .cell button:text('暂停')")
            await p.select_option("#mode", "confluence")
            await p.select_option("#subChange", "gain")
            await p.fill("#cooldown", "35")
            monkeypatch.setattr(alerts, "now", lambda: clock)
            pool = create_pool(org.service.app_url)
            await pool.open()
            try:
                await alerts.tick(pool, org.market, "test-site")
                clock += alerts.SPAN
                await alerts.tick(pool, org.market, "test-site")
            finally:
                await pool.close()
            await button("刷新提醒")
            await p.wait_for_selector(".sub-proof")
            assert await p.input_value("#cooldown") == "35"
            assert await p.input_value("#subChange") == "gain"
            assert "压力减弱" in await p.inner_text(".sub-proof")
            assert "已暂停" in await p.inner_text("#rules")
            await p.locator(".sub-proof summary").first.click()
            assert "触点" in await p.inner_text(".sub-proof")
            await button("共振复盘")
            await p.wait_for_selector(".sr-plot svg")
            assert "行情版本一致" in await p.inner_text(".sr-status")
            assert "证据吻合" in await p.inner_text(".sr-status")
            assert await p.locator(".sr-plot svg").count() == 2
            assert "①" in await p.inner_text(".sr-grid")
            assert await p.locator("#panel").evaluate(
                "el=>el.scrollWidth<=el.clientWidth+1"
            )
            # Both higher periods share a close even as the 15m message moves.
            await button("15 分钟")
            prices = p.locator(".sr-price")
            stamps = p.locator(".sr-stamp")
            first, last = await prices.all_text_contents()
            assert first.startswith("15 分钟收盘 ") and last == "15 分钟收盘 112"
            before, after = await stamps.all_text_contents()
            assert before != after
            for frame in ("1 小时", "4 小时"):
                await button(frame)
                assert "使用同一根" in await p.inner_text(".sr-body")
                assert await stamps.all_text_contents() == [before, before]
                assert await prices.all_text_contents() == [first.replace("15 分钟", frame)] * 2
                basis = await p.locator(".sr-basis").last.inner_text()
                assert after in basis and "原消息 112 · 本次 112" in basis
            revision = True
            await button("重新核对")
            await p.wait_for_selector(".sr-plot svg")
            assert "行情有修订" in await p.inner_text(".sr-status")
            assert await p.inner_text('.sr-tabs [aria-pressed="true"]') == "4 小时"
            assert await p.locator("#panel").evaluate(
                "el=>el.scrollWidth<=el.clientWidth+1"
            )
            await button("返回收件箱")
            assert await p.input_value("#cooldown") == "35"
            await p.set_viewport_size({"width": 1280, "height": 840})
            await button("共振复盘")
            await p.wait_for_selector(".sr-plot svg")
            assert "行情有修订" in await p.inner_text(".sr-status")
            await button("15 分钟 · 修订")
            assert await p.locator(".sr-frame.sr-revised").count() == 1
            await button("返回收件箱")
            missing = True
            await button("共振复盘")
            await p.wait_for_selector(".sr-status")
            assert "历史待核" in await p.inner_text(".sr-status")
            assert not await p.locator(".sr-plot svg").count()
            missing = False
            await button("重新核对")
            await p.wait_for_selector(".sr-plot svg")
            await button("返回收件箱")
            assert await p.locator("#panel").evaluate(
                "el=>el.scrollWidth<=el.clientWidth+1"
            )
            await button("标已读")
            await p.wait_for_selector("#mail button:text('标已读')", state="detached")
            await p.locator("#rules").get_by_text("删除").click()
            await p.wait_for_selector("#rules .cell", state="detached")
            # A late authorized response must not resurrect an abandoned view.
            for revoke in (False, True):
                hold, waiting, released = (
                    asyncio.Event(),
                    asyncio.Event(),
                    asyncio.Event(),
                )

                async def late(route):
                    response = await route.fetch()
                    if "frame=4h" in route.request.url and not waiting.is_set():
                        waiting.set()
                        await hold.wait()
                    await route.fulfill(response=response)
                    if "frame=4h" in route.request.url:
                        released.set()

                await p.route("**/bars?*", late)
                try:
                    await p.locator(".sub-proof summary").first.click()
                    await button("共振复盘")
                    await asyncio.wait_for(waiting.wait(), timeout=6)
                    if revoke:
                        grant(org, org.alice_id, [])
                    else:
                        await p.click("#close")
                    hold.set()
                    await asyncio.wait_for(released.wait(), timeout=6)
                    await p.wait_for_selector("#subComparison", state="detached")
                    await p.wait_for_selector("#mail", state="detached")
                    assert not await p.locator(".sr-plot").count()
                finally:
                    hold.set()
                    await p.unroute("**/bars?*", late)
                if not revoke:
                    await button("提醒")
            assert not errors
        finally:
            await browser.close()
