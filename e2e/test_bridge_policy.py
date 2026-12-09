"""What the client offers and says when the bridge allows only some relays or signup needs an invite."""

import json

from playwright.sync_api import expect

from helpers import RELAY, set_passphrase

ED25519_BASE_POINT = "58" + "66" * 31


def test_login_explains_a_refused_relay(page):
    set_passphrase(page)
    page.get_by_role("button", name="Log in with address and password").click()
    form = page.locator("form")
    # The bridge never connects to IP addresses, so it refuses this one whatever it allows.
    form.locator(".field", has_text="E-mail address").locator("input").fill("someone@127.0.0.1")
    form.locator(".field", has_text="Password").locator("input").fill("secret")
    page.get_by_role("button", name="Log in").click()
    expect(form.locator(".error")).to_have_text(
        "This server does not connect to 127.0.0.1. Ask its operator to allow this relay."
    )


def test_bridge_outside_the_csp_is_explained(page):
    set_passphrase(page)
    page.get_by_role("button", name="Log in with address and password").click()
    form = page.locator("form")
    form.locator(".field", has_text="E-mail address").locator("input").fill(f"someone@{RELAY}")
    form.locator(".field", has_text="Password").locator("input").fill("secret")
    form.locator("summary", has_text="Advanced").click()
    form.locator(".field", has_text="Bridge URL").locator("input").fill("wss://bridge.example.org/bridge")
    page.get_by_role("button", name="Log in").click()
    expect(form.locator(".error")).to_contain_text("may not connect to the bridge at wss://bridge.example.org")


def test_transfer_relay_outside_the_csp_is_explained(page):
    code = "DCBACKUP5:tok3n&" + json.dumps(
        {"node_id": ED25519_BASE_POINT, "relay_url": "https://iroh.example.org/", "direct_addresses": []}
    )
    set_passphrase(page)
    page.get_by_role("button", name="My profile is in another browser").click()
    page.locator(".way .field", has_text="Link or code from the other browser").locator("input").fill(code)
    page.get_by_role("button", name="Take over profile").click()
    expect(page.locator(".way .error")).to_contain_text("This server does not allow connections to iroh.example.org")
