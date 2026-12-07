"""Subresource integrity: the browser refuses scripts and WebAssembly that differ from the build."""

import re

from playwright.sync_api import expect

from helpers import PASSPHRASE, open_chat

# An empty custom section keeps the module valid, so only the integrity check can reject it.
WASM_SECTION = b"\x00\x05\x04test"


def alter_chunks(page, entry):
    """Serves every chunk except `entry` with an added statement that marks it as run."""
    altered = []

    def serve(route):
        if entry in route.request.url:
            route.continue_()
            return
        altered.append(route.request.url)
        body = route.fetch().body() + b"\n;globalThis.altered = true;\n"
        route.fulfill(body=body, content_type="text/javascript")

    page.route("**/assets/*.js", serve)
    return altered


def test_altered_chunk_is_not_run(web):
    page = web.page
    open_chat(page, "Phone")
    entry = page.evaluate("() => document.querySelector('script[type=module]').src")
    altered = alter_chunks(page, entry)
    page.get_by_role("button", name="Insert emoji").click()
    page.wait_for_timeout(2000)
    assert altered, "no chunk was loaded"
    assert page.evaluate("() => globalThis.altered") is None


def test_altered_webassembly_is_not_used(web):
    page = web.page
    altered = []

    def serve(route):
        altered.append(route.request.url)
        route.fulfill(body=route.fetch().body() + WASM_SECTION, content_type="application/wasm")

    page.route("**/kitepost_core_bg-*.wasm", serve)
    page.reload()
    page.locator('input[type="password"]').fill(PASSPHRASE)
    page.get_by_role("button", name="Unlock").click()
    # Chromium and Firefox report it like a network error.
    expect(page.get_by_text(re.compile("Failed to fetch|NetworkError"))).to_be_visible()
    assert altered, "the core was not requested"
    expect(page.locator(".chatlist")).to_have_count(0)
