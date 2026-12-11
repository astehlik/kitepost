"""The connection step before the passphrase, and changing the connection during the setup."""

import re

from playwright.sync_api import expect

from helpers import PASSPHRASE, RELAY, URL, connection_card, set_passphrase


def restrict(page, hosts, **config):
    page.route("**/bridge/policy", lambda route: route.fulfill(json={"hosts": hosts}))
    if config:
        page.route("**/config.json", lambda route: route.fulfill(json=config))


def invite_url(addr):
    return f"{URL}#login=dclogin:{addr}?p=secret"


def test_nothing_to_choose_starts_with_the_passphrase(page):
    page.goto(URL)
    expect(page.locator(".step-legend")).to_have_text("Step 1 of 2: Passphrase")
    expect(page.get_by_role("heading", name="Your mailbox key")).to_be_visible()
    expect(page.get_by_label("Repeat passphrase")).to_be_visible()
    expect(page.get_by_role("button", name="Back", exact=True)).to_have_count(0)


def test_connection_comes_before_the_passphrase(page):
    restrict(page, [RELAY, "b.example.org"], defaultRelay=RELAY, signup="invite", localBridge=True)
    page.goto(URL)
    connection = page.locator(".connection")
    expect(page.get_by_role("heading", name="Show the postman the way …")).to_be_visible()
    expect(page.locator(".step-legend")).to_have_text("Step 1 of 3: Connection")
    expect(connection.locator(".way-option strong")).to_have_text(
        [
            f"An address @{RELAY}",
            "An address @b.example.org",
            "A completely different address",
            "Everything through this computer",
        ]
    )
    own = connection_card(page, f"An address @{RELAY}")
    expect(own).to_contain_text(f"A new address @{RELAY} needs an invite link.")
    expect(connection.get_by_role("button", name=f"An address @{RELAY}")).to_be_visible()
    expect(connection.get_by_role("button", name="Continue")).to_have_count(0)

    own.click()
    expect(page.get_by_role("heading", name="Your mailbox key")).to_be_visible()
    expect(page.locator(".step-legend")).to_have_text("Step 2 of 3: Passphrase")
    expect(page).to_have_url(re.compile("#setup=passphrase$"))
    page.reload()
    expect(page.get_by_role("heading", name="Your mailbox key")).to_be_visible()
    page.get_by_role("button", name="Back", exact=True).click()
    expect(connection).to_be_visible()
    expect(page).not_to_have_url(re.compile("#"))


def test_several_supported_addresses_are_folded_into_their_card(page):
    restrict(page, [RELAY, "a.example.org", "b.example.org"], defaultRelay=RELAY)
    page.goto(URL)
    card = connection_card(page, "Another address this server supports")
    addresses = card.locator(".supported li")
    expect(addresses).to_have_count(2)
    expect(addresses.first).to_be_hidden()
    card.locator("summary", has_text="Supported addresses").click()
    expect(addresses).to_have_text(["@a.example.org", "@b.example.org"])
    expect(page.get_by_role("heading", name="Show the postman the way …")).to_be_visible()

    # A real click on the text: Playwright refuses it, since the card's button covers the whole card.
    box = card.locator("small").bounding_box()
    page.mouse.click(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)
    expect(page.get_by_role("heading", name="Your mailbox key")).to_be_visible()


def test_invite_skips_the_connection_when_its_relay_is_reached(page):
    restrict(page, [RELAY], localBridge=True)
    page.goto(invite_url(f"abcdefghi@{RELAY}"))
    expect(page.get_by_label("Repeat passphrase")).to_be_visible()
    expect(page.get_by_role("heading", name="Your mailbox key")).to_be_visible()


def test_invite_for_a_refused_relay_asks_for_the_local_bridge(page):
    restrict(page, ["other.example.org"], localBridge=True)
    page.goto(invite_url(f"abcdefghi@{RELAY}"))
    expect(page.locator(".connection .notice")).to_have_text(
        f"Your invite is for {RELAY}, which this server does not connect to."
        " Set up the bridge on this computer to use it."
    )


def test_the_own_address_needs_an_invite_and_survives_a_reload(page):
    restrict(page, [RELAY, "b.example.org"], defaultRelay=RELAY, signup="invite")
    set_passphrase(page, connection=f"An address @{RELAY}")
    ways = page.locator(".ways")
    expect(ways).to_contain_text(f"A new address @{RELAY} needs an invite link.")
    expect(page.get_by_role("button", name="Create a new profile")).to_have_count(0)
    summary = page.locator(".connection-summary")
    expect(summary).to_have_text(f"Set up for addresses @{RELAY}. Change")

    page.reload()
    page.locator('input[type="password"]').fill(PASSPHRASE)
    page.get_by_role("button", name="Unlock").click()
    expect(summary).to_have_text(f"Set up for addresses @{RELAY}. Change")
    expect(page.get_by_role("button", name="Create a new profile")).to_have_count(0)


def test_changing_the_connection_keeps_what_was_typed(page):
    restrict(page, [RELAY, "b.example.org"], defaultRelay=RELAY)
    set_passphrase(page, connection=f"An address @{RELAY}")
    page.get_by_role("button", name="Create a new profile").click()
    form = page.locator("form")
    expect(form).to_contain_text(f"Your address is created on {RELAY}.")
    expect(page.locator(".step-legend")).to_have_text("Step 3 of 3: Profile")
    form.locator(".field", has_text="Display name").locator("input").fill("Webby")
    form.get_by_role("button", name="Use another address").click()

    expect(page.get_by_role("heading", name="Show the postman the way …")).to_be_visible()
    expect(page).to_have_url(re.compile("#setup=connection$"))
    connection_card(page, "An address @b.example.org").click()
    expect(page.get_by_role("heading", name="Create a new profile")).to_be_visible()
    expect(form).to_contain_text("Your address is created on b.example.org.")
    expect(form.locator(".field", has_text="Display name").locator("input")).to_have_value("Webby")
    expect(page).to_have_url(re.compile("#setup=new$"))


def test_a_preset_step_survives_the_connection_and_the_passphrase(page):
    restrict(page, [RELAY])
    page.goto(f"{URL}#setup=deltaChat")
    page.locator(".connection").get_by_role("button", name="Continue").click()
    page.locator('input[type="password"]').nth(0).fill(PASSPHRASE)
    page.locator('input[type="password"]').nth(1).fill(PASSPHRASE)
    page.get_by_role("button", name="Continue").click()
    expect(page.locator(".way").get_by_role("button", name="Import backup")).to_be_visible()
    expect(page).to_have_url(re.compile("#setup=deltaChat$"))
