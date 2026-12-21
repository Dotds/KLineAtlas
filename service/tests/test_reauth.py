import pytest
from .test_browser import sign_in, playwright_api, ALICE
from .helpers import login, begin_flow
from urllib.parse import urlparse, parse_qs


def test_step_up_requests_present_authentication(service, stub):
    client = service.client()
    assert login(client, stub, "alice", invite=service.invite(ALICE)).status_code == 200
    service.execute(
        "UPDATE atlas.sessions SET last_auth_at = now() - interval '10 minutes'"
    )
    response = begin_flow(client, step_up="1")
    params = parse_qs(urlparse(response.headers["location"]).query)
    assert params.get("max_age") == ["0"] or "login" in params.get("prompt", [])


@pytest.mark.browser
@pytest.mark.anyio
async def test_idle_page_relocks_without_a_click(service, stub):
    async with playwright_api.async_playwright() as pw:
        browser = await pw.chromium.launch(args=["--no-sandbox"])
        try:
            context = await browser.new_context()
            page = await sign_in(
                context, service, stub, "alice", invite=service.invite(ALICE)
            )
            assert await page.get_by_text("林安", exact=True).is_visible()
            await page.clock.install()
            service.execute(
                "UPDATE atlas.sessions SET last_active_at = now() - interval '31 minutes'"
            )
            await page.clock.fast_forward(31 * 60 * 1000)
            blocked = await context.request.get(service.base_url + "/api/v1/me")
            assert blocked.status == 401
            await playwright_api.expect(
                page.get_by_text("林安", exact=True)
            ).not_to_be_visible(timeout=5000)
        finally:
            await browser.close()
