"""What the client offers and says when the bridge allows only some relays or signup needs an invite."""

import json
import urllib.request

from playwright.sync_api import expect

from helpers import RELAY, URL, reload_and_unlock, set_passphrase, skip_phone

ED25519_BASE_POINT = "58" + "66" * 31


def restrict(page, hosts, **config):
    page.route("**/bridge/policy", lambda route: route.fulfill(json={"hosts": hosts}))
    if config:
        page.route("**/config.json", lambda route: route.fulfill(json=config))


def test_bridge_publishes_its_allowed_hosts():
    with urllib.request.urlopen(f"{URL}bridge/policy") as res:
        assert json.load(res) == {"hosts": [], "api": 1}


def test_invite_only_relay_offers_no_new_profile(page):
    restrict(page, [RELAY], defaultRelay=RELAY, signup="invite")
    set_passphrase(page, connection=True)
    expect(page.get_by_role("button", name="Log in with address and password")).to_be_visible()
    expect(page.get_by_role("button", name="Create a new profile")).to_have_count(0)
    expect(page.locator(".ways")).to_contain_text("you need an invite link")


def test_several_allowed_relays_are_offered_in_a_select(page):
    restrict(page, ["a.example.org", "b.example.org", RELAY], defaultRelay=RELAY, signup="invite")
    set_passphrase(page, connection=True)
    page.get_by_role("button", name="Create a new profile").click()
    select = page.locator(".field", has_text="Chatmail relay").locator("select")
    expect(select.locator("option")).to_have_text(["a.example.org", "b.example.org"])
    expect(page.locator("form").get_by_role("button", name="Use another relay")).to_be_visible()
    expect(page.locator("summary", has_text="Advanced")).to_have_count(0)


def test_only_allowed_relay_needs_no_input_and_others_are_marked(page):
    restrict(page, [RELAY], defaultRelay=RELAY)
    set_passphrase(page, connection=True)
    page.get_by_role("button", name="Create a new profile").click()
    expect(page.locator("form")).to_contain_text(f"Your address is created on {RELAY}.")
    expect(page.locator(".field", has_text="Chatmail relay")).to_have_count(0)
    page.locator(".field", has_text="Display name").locator("input").fill("Webby")
    page.get_by_role("button", name="Create profile").click()
    skip_phone(page)

    page.get_by_role("button", name="Settings").first.click()
    relays = page.locator(".settings .relays")
    expect(relays.locator("li")).to_have_count(1)
    expect(relays).not_to_contain_text("does not connect")
    page.locator(".settings").get_by_role("button", name="Add relay").click()
    dialog = page.locator("dialog", has_text="Add relay")
    expect(dialog.locator(".field", has_text="E-mail address")).to_be_visible()
    expect(dialog.get_by_label("Use an existing address")).to_have_count(0)
    expect(dialog).to_contain_text(f"This server connects only to these relays: {RELAY}")
    dialog.get_by_role("button", name="Cancel").click()

    page.unroute("**/bridge/policy")
    restrict(page, ["other.example.org"])
    reload_and_unlock(page)
    page.get_by_role("button", name="Settings").first.click()
    expect(relays.locator("li")).to_contain_text("This server does not connect to this relay.")


def test_login_names_allowed_relays_and_explains_a_refused_one(page):
    restrict(page, [RELAY])
    set_passphrase(page, connection=True)
    page.get_by_role("button", name="Log in with address and password").click()
    form = page.locator("form")
    expect(form).to_contain_text(f"This server connects only to these relays: {RELAY}")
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
    page.get_by_role("button", name="Back", exact=True).click()
    page.locator(".connection-summary").get_by_role("button", name="Change").click()
    connection = page.locator("form.connection")
    connection.locator("summary", has_text="Advanced").click()
    connection.locator(".field", has_text="Bridge URL").locator("input").fill("wss://bridge.example.org/bridge")
    connection.get_by_role("button", name="Done").click()
    expect(page.locator(".connection-summary")).to_contain_text("through the bridge wss://bridge.example.org/bridge")
    page.get_by_role("button", name="Log in with address and password").click()
    expect(form.locator(".field", has_text="E-mail address").locator("input")).to_have_value(f"someone@{RELAY}")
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
