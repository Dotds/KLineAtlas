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
