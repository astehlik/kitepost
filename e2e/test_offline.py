from playwright.sync_api import expect

from helpers import URL, set_passphrase


def test_app_starts_offline(browser):
    context = browser.new_context(service_workers="allow")
    try:
        page = context.new_page()
        page.goto(URL)
        # wait_for_function() would take the Promise of an async function as true.
        for _ in range(50):
            if page.evaluate(
                "async () => !!(await navigator.serviceWorker.ready).active && !!navigator.serviceWorker.controller"
            ):
                break
            page.wait_for_timeout(200)
        cached = page.evaluate("""async () => {
          const keys = (await caches.keys()).filter(k => k.startsWith('postmaennche-'));
          return keys.length === 1 ? (await (await caches.open(keys[0])).keys()).map(r => new URL(r.url).pathname) : keys;
        }""")
        assert any(p.endswith(".wasm") for p in cached) and any(p.endswith("/index.html") for p in cached), cached
        # Firefox serves pages from its HTTP cache when offline, so only Chromium shows that the worker answers.
        context.set_offline(True)
        page.reload()
        # The account setup waits for the core, so its screen shows that the WebAssembly came from the cache too.
        set_passphrase(page)
        expect(page.get_by_role("button", name="I already use Delta Chat")).to_be_visible()
    finally:
        context.close()
