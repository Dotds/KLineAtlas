"""AC08-5、ISO-07：同机换人与浏览器双上下文。需要 Playwright 与 Chromium。"""
import asyncio

import pytest

playwright_api = pytest.importorskip("playwright.async_api", reason="需要 Playwright")

ALICE = "lin.an@example.test"
BOB = "gu.ning@example.test"


async def sign_in(context, service, stub, identity: str, invite: str | None = None):
    page = await context.new_page()
    await page.goto(f"{stub.issuer}/select?identity={identity}")
    target = service.base_url + (f"/auth/start?invite={invite}" if invite else "/login")
    await page.goto(target)
    await page.click("button[type=submit]")
    await page.wait_for_url(lambda url: url == service.base_url + "/")
    return page


async def assert_no_trace(page, name: str, base_url: str) -> None:
    assert name not in (await page.content())
    if page.url.startswith(base_url):
        stored = await page.evaluate(
            "Object.keys(localStorage).length + Object.keys(sessionStorage).length")
        assert stored == 0


@pytest.mark.browser
@pytest.mark.anyio
async def test_switching_member_leaves_no_trace(service, stub):
    """AC08-5、ISO-07：两个标签登录同一人，退出后换人，旧响应与后退前进都不出现前一人数据。"""
    async with playwright_api.async_playwright() as playwright:
        browser = await playwright.chromium.launch(args=["--no-sandbox"])
        context = await browser.new_context()
        try:
            first = await sign_in(context, service, stub, "alice", invite=service.invite(ALICE))
            assert "林安" in (await first.content())
            second = await context.new_page()
            await second.goto(service.base_url + "/")
            assert "林安" in (await second.content())

            # 标签一发出一个慢请求，响应在换人之后才到达。
            async def slow(route):
                await asyncio.sleep(1.5)
                try:
                    await route.continue_()
                except Exception:
                    pass  # 页面已离开，请求被浏览器取消
            await first.route("**/api/v1/me/preferences", slow)
            await first.click("#pref-toggle")

            # 标签二退出，标签一收到通知后遮挡并回到登录页。
            await second.click('form[data-logout="current"] button')
            await second.wait_for_url(lambda url: url == service.base_url + "/login?logged_out=1")
            assert "已退出" in (await second.content())
            await first.wait_for_url(lambda url: url.startswith(service.base_url + "/login"))
            await playwright_api.expect(first).to_have_title("登录 · 烛图")
            await assert_no_trace(first, "林安", service.base_url)

            # 同一台设备登录另一位成员。
            token = service.invite(BOB)
            await second.goto(f"{stub.issuer}/select?identity=bob")
            await second.goto(service.base_url + "/auth/start?invite=" + token)
            await second.click("button[type=submit]")
            await second.wait_for_url(lambda url: url == service.base_url + "/")
            assert "顾宁" in (await second.content())

            # 旧响应此时才到，两个标签都不出现前一人数据。
            await asyncio.sleep(2)
            for page in (first, second):
                await assert_no_trace(page, "林安", service.base_url)

            # 后退再前进。
            for _ in range(3):
                await first.go_back()
                await first.wait_for_load_state("networkidle")
                await assert_no_trace(first, "林安", service.base_url)
            await first.go_forward()
            await first.wait_for_load_state("networkidle")
            await assert_no_trace(first, "林安", service.base_url)
            await second.go_back()
            await second.wait_for_load_state("networkidle")
            await assert_no_trace(second, "林安", service.base_url)
        finally:
            await browser.close()


@pytest.mark.browser
@pytest.mark.anyio
async def test_failed_logout_stays_locked_across_navigation(service, stub):
    """退出请求失败后锁屏跨导航存活：刷新看不到上一位使用者，联网后由服务器撤销会话。"""
    async with playwright_api.async_playwright() as playwright:
        browser = await playwright.chromium.launch(args=["--no-sandbox"])
        context = await browser.new_context()
        try:
            page = await sign_in(context, service, stub, "alice", invite=service.invite(ALICE))
            assert "林安" in (await page.content())

            # 模拟退出请求因离线没有送达：标记已写入，服务器会话仍然有效。
            await page.evaluate("document.cookie = 'atlas_lock=1; path=/'")
            assert service.scalar("SELECT count(*) FROM atlas.sessions WHERE revoked_at IS NULL") == 1
            await page.reload()
            await page.wait_for_url(lambda url: url.startswith(service.base_url + "/login"))
            assert "已退出" in (await page.content()) and "林安" not in (await page.content())
            assert service.scalar("SELECT count(*) FROM atlas.sessions WHERE revoked_at IS NULL") == 0

            # 真实点击：退出请求被中断时标记仍然生效，下一次导航由服务器撤销会话。
            second = await sign_in(context, service, stub, "alice")

            async def offline(route):
                await route.abort()
            await second.route("**/api/v1/logout", offline)
            await second.click('form[data-logout="current"] button')
            await second.wait_for_url(lambda url: url == service.base_url + "/login?logged_out=1")
            assert "已退出" in (await second.content()) and "林安" not in (await second.content())
            assert service.scalar("SELECT count(*) FROM atlas.sessions WHERE revoked_at IS NULL") == 0
        finally:
            await browser.close()


@pytest.mark.browser
@pytest.mark.anyio
async def test_logout_all_without_step_up_logs_out_this_device(service, stub):
    """未再次认证就退出全部设备：先退出本设备并说明，不跳回首页，也不展示上一位使用者。"""
    async with playwright_api.async_playwright() as playwright:
        browser = await playwright.chromium.launch(args=["--no-sandbox"])
        try:
            context = await browser.new_context()
            page = await sign_in(context, service, stub, "alice", invite=service.invite(ALICE))
            await sign_in(await browser.new_context(), service, stub, "alice")
            service.execute("UPDATE atlas.sessions SET last_auth_at = now() - interval '10 minutes'")
            await page.click('form[data-logout="all"] button')
            await page.wait_for_url(lambda url: url == service.base_url + "/login?logged_out=1&all=1")
            assert "已退出本设备" in (await page.content()) and "林安" not in (await page.content())
            assert service.scalar("SELECT count(*) FROM atlas.sessions WHERE revoked_at IS NULL") == 1

            # 重新登录后再次认证未过期，退出全部设备。
            await sign_in(context, service, stub, "alice")
            await page.goto(service.base_url + "/")
            await page.click('form[data-logout="all"] button')
            await page.wait_for_url(lambda url: url == service.base_url + "/login?logged_out=1")
            assert service.scalar("SELECT count(*) FROM atlas.sessions WHERE revoked_at IS NULL") == 0
        finally:
            await browser.close()


@pytest.mark.browser
@pytest.mark.anyio
async def test_two_browsers_are_isolated(service, stub):
    """两个浏览器上下文各自登录，互不看到对方，偏好也互不影响。"""
    async with playwright_api.async_playwright() as playwright:
        browser = await playwright.chromium.launch(args=["--no-sandbox"])
        try:
            alice = await sign_in(await browser.new_context(), service, stub, "alice",
                                  invite=service.invite(ALICE))
            bob = await sign_in(await browser.new_context(), service, stub, "bob",
                                invite=service.invite(BOB))
            assert "林安" in (await alice.content()) and "林安" not in (await bob.content())
            assert "顾宁" in (await bob.content()) and "顾宁" not in (await alice.content())

            await alice.click("#pref-toggle")
            await playwright_api.expect(alice.locator("#pref-value")).to_have_text("红跌绿涨")
            await alice.reload()
            assert "红跌绿涨" in (await alice.content())
            await bob.reload()
            assert "红涨绿跌" in (await bob.content())

            await alice.goto(service.base_url + "/sessions")
            assert await alice.locator("table tbody tr").count() == 1
            assert "顾宁" not in (await alice.content())
        finally:
            await browser.close()
