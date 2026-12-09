from playwright.sync_api import expect

from helpers import PASSPHRASE


def hold_core(page):
    """Holds back the core WebAssembly until the returned function is called."""
    held = []
    page.route("**/postmaennche_core_bg-*.wasm", lambda route: held.append(route))

    def release():
        assert held, "the core was not requested"
        for route in held:
            route.continue_()
        page.unroute("**/postmaennche_core_bg-*.wasm")

    return release


def test_unlock_and_loading_screens_while_the_core_loads(web):
    page = web.page
    release = hold_core(page)
    page.reload()
    page.locator('input[type="password"]').fill(PASSPHRASE)
    page.get_by_role("button", name="Unlock").click()
    expect(page.get_by_role("heading", name="Opening your chats")).to_be_visible()
    expect(page.get_by_role("progressbar", name="Opening your chats")).to_be_visible()
    release()
    expect(page.locator(".chatlist")).to_be_visible()
