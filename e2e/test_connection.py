"""The connection step before the passphrase, and changing the connection during the setup."""

import re

from playwright.sync_api import expect

from helpers import PASSPHRASE, RELAY, URL, set_passphrase


def restrict(page, hosts, **config):
    page.route("**/bridge/policy", lambda route: route.fulfill(json={"hosts": hosts}))
    if config:
        page.route("**/config.json", lambda route: route.fulfill(json=config))


def invite_url(addr):
    return f"{URL}#login=dclogin:{addr}?p=secret"


def test_nothing_to_choose_starts_with_the_passphrase(page):
    page.goto(URL)
    expect(page.get_by_role("heading", name="Welcome to Postmännche")).to_be_visible()
    expect(page.get_by_label("Repeat passphrase")).to_be_visible()
    expect(page.get_by_role("button", name="Back", exact=True)).to_have_count(0)


def test_connection_comes_before_the_passphrase(page):
    restrict(page, [RELAY, "b.example.org"], defaultRelay=RELAY, signup="invite", localBridge=True)
    page.goto(URL)
    connection = page.locator("form.connection")
    expect(page.get_by_role("heading", name="Show the postman the way …")).to_be_visible()
    expect(connection.locator(".relay-list li")).to_have_text([RELAY, "b.example.org"])
    expect(connection).to_contain_text(f"A new address on {RELAY} needs an invite link.")
    expect(connection.get_by_role("button", name="Use a bridge on this computer")).to_be_visible()

    connection.get_by_role("button", name="Continue").click()
    expect(page.get_by_role("heading", name="Choose a passphrase")).to_be_visible()
    expect(page).to_have_url(re.compile("#setup=passphrase$"))
    page.reload()
    expect(page.get_by_role("heading", name="Choose a passphrase")).to_be_visible()
    page.get_by_role("button", name="Back", exact=True).click()
    expect(connection).to_be_visible()
    expect(page).not_to_have_url(re.compile("#"))


def test_invite_skips_the_connection_when_its_relay_is_reached(page):
    restrict(page, [RELAY], localBridge=True)
    page.goto(invite_url(f"abcdefghi@{RELAY}"))
    expect(page.get_by_label("Repeat passphrase")).to_be_visible()
    expect(page.get_by_role("heading", name="Welcome to Postmännche")).to_be_visible()


def test_invite_for_a_refused_relay_asks_for_the_local_bridge(page):
    restrict(page, ["other.example.org"], localBridge=True)
    page.goto(invite_url(f"abcdefghi@{RELAY}"))
    expect(page.locator("form.connection .notice")).to_have_text(
        f"Your invite is for {RELAY}, which this server does not connect to."
        " Set up the bridge on this computer to use it."
    )


def test_changing_the_connection_keeps_what_was_typed(page):
    restrict(page, [RELAY])
    set_passphrase(page, connection=True)
    page.get_by_role("button", name="Create a new profile").click()
    form = page.locator("form")
    expect(form).to_contain_text(f"Your address is created on {RELAY}.")
    form.locator(".field", has_text="Display name").locator("input").fill("Webby")
    form.get_by_role("button", name="Use another relay").click()

    connection = page.locator("form.connection")
    expect(page.get_by_role("heading", name="Show the postman the way …")).to_be_visible()
    expect(page).to_have_url(re.compile("#setup=connection$"))
    connection.get_by_role("button", name="Done").click()
    expect(page.get_by_role("heading", name="Create a new profile")).to_be_visible()
    expect(form.locator(".field", has_text="Display name").locator("input")).to_have_value("Webby")
    expect(page).to_have_url(re.compile("#setup=new$"))


def test_custom_bridge_survives_a_reload(page):
    set_passphrase(page)
    page.locator(".connection-summary").get_by_role("button", name="Change").click()
    connection = page.locator("form.connection")
    connection.locator("summary", has_text="Advanced").click()
    connection.locator(".field", has_text="Bridge URL").locator("input").fill("wss://bridge.example.org/bridge")
    connection.get_by_role("button", name="Done").click()
    summary = page.locator(".connection-summary")
    expect(summary).to_have_text("Connected through the bridge wss://bridge.example.org/bridge. Change")

    page.reload()
    page.locator('input[type="password"]').fill(PASSPHRASE)
    page.get_by_role("button", name="Unlock").click()
    expect(summary).to_contain_text("wss://bridge.example.org/bridge")


def test_a_preset_step_survives_the_connection_and_the_passphrase(page):
    restrict(page, [RELAY])
    page.goto(f"{URL}#setup=deltaChat")
    page.locator("form.connection").get_by_role("button", name="Continue").click()
    page.locator('input[type="password"]').nth(0).fill(PASSPHRASE)
    page.locator('input[type="password"]').nth(1).fill(PASSPHRASE)
    page.get_by_role("button", name="Continue").click()
    expect(page.locator(".way").get_by_role("button", name="Import backup")).to_be_visible()
    expect(page).to_have_url(re.compile("#setup=deltaChat$"))
