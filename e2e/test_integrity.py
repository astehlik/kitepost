"""Subresource integrity: the browser refuses scripts and WebAssembly that differ from the build."""

from playwright.sync_api import expect

from helpers import PASSPHRASE, URL, open_chat

# An empty custom section keeps the module valid, so only the integrity check can reject it.
WASM_SECTION = b"\x00\x05\x04test"
MARKER = b"\n;globalThis.altered = true;\n"
BLOCKED = "The server delivered a file that differs from this version of Postmännche."


def alter_chunks(page, entry):
    """Serves every chunk except `entry` with an added statement that marks it as run."""
    altered = []

    def serve(route):
        if entry in route.request.url:
            route.continue_()
            return
        altered.append(route.request.url)
        route.fulfill(body=route.fetch().body() + MARKER, content_type="text/javascript")

    page.route("**/assets/*.js", serve)
    return altered


def alter(page, pattern, suffix, content_type):
    def serve(route):
        route.fulfill(body=route.fetch().body() + suffix, content_type=content_type)

    page.route(pattern, serve)


def test_altered_chunk_is_not_run(web):
    page = web.page
    open_chat(page, "Phone")
    entry = page.evaluate("() => document.querySelector('script[type=module]').src")
    altered = alter_chunks(page, entry)
    page.get_by_role("button", name="Insert emoji").click()
    expect(page.locator(".update-bar")).to_contain_text(BLOCKED)
    assert altered, "no chunk was loaded"
    assert page.evaluate("() => globalThis.altered") is None


def test_altered_webassembly_is_not_used(web):
    page = web.page
    loads, checks = [], []

    def serve(route):
        if loads:
            checks.append(route)
            return
        loads.append(route)
        route.fulfill(body=route.fetch().body() + WASM_SECTION, content_type="application/wasm")

    page.route("**/postmaennche_core_bg-*.wasm", serve)
    page.reload()
    page.locator('input[type="password"]').fill(PASSPHRASE)
    page.get_by_role("button", name="Unlock").click()
    # The unlock shows its loading screen after 300 ms; a slower check must still end on the form.
    page.wait_for_timeout(1000)
    for route in checks:
        route.fulfill(body=route.fetch().body() + WASM_SECTION, content_type="application/wasm")
    expect(page.locator("form").get_by_text(BLOCKED)).to_be_visible()
    expect(page.locator(".update-bar")).to_contain_text(BLOCKED)
    expect(page.locator(".chatlist")).to_have_count(0)


def test_start_stops_at_an_altered_script(page):
    alter(page, "**/assets/index-*.js", MARKER, "text/javascript")
    page.goto(URL)
    alert = page.get_by_role("alert")
    expect(alert.get_by_role("heading")).to_have_text(
        "Postmännche was not started: the server delivered a file that differs from this version."
    )
    assert page.evaluate("() => globalThis.altered") is None
    with page.expect_navigation():
        alert.get_by_role("button", name="Reload").click()


def test_start_error_without_the_script_names_the_connection(page):
    page.context.add_cookies([{"name": "postmaennche_lang", "value": "de", "url": URL}])
    page.route("**/assets/index-*.js", lambda route: route.abort())
    page.goto(URL)
    expect(page.get_by_role("alert").get_by_role("heading")).to_have_text(
        "Des Postmännche konnte nicht geladen werden."
    )


def test_app_starts_below_the_error_when_only_a_style_is_altered(page):
    alter(page, "**/assets/index-*.css", b"\nbody { color: red; }\n", "text/css")
    page.goto(URL)
    expect(page.get_by_role("alert").get_by_role("heading")).to_contain_text("Postmännche was not started")
    expect(page.get_by_role("button", name="Continue")).to_be_visible()
