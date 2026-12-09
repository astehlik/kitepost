"""The ways to start: a new profile, the profile from Delta Chat or another browser, or a login."""

import re

import pytest
from playwright.sync_api import expect

from helpers import PASSPHRASE, URL, set_passphrase


def test_start_page_explains_the_ways_before_asking(page):
    set_passphrase(page)
    for name, text in [
        ("Create a new profile", "only enter a name"),
        ("I already use Delta Chat", "all chats and contacts"),
        ("My profile is in another browser", "both browsers use it"),
        ("Log in with address and password", "no device uses yet"),
    ]:
        expect(page.get_by_role("button", name=name)).to_contain_text(text)
    expect(page.locator("input")).to_have_count(0)


def test_new_profile_picks_a_relay_automatically(page):
    set_passphrase(page)
    page.get_by_role("button", name="Create a new profile").click()
    expect(page.get_by_role("heading", name="Create a new profile")).to_be_visible()
    expect(page.locator("form")).to_contain_text("server for your address is picked automatically")
    expect(page.locator(".field", has_text="Chatmail relay")).to_be_hidden()
    page.locator("summary", has_text="Advanced").click()
    relay = page.locator(".field", has_text="Chatmail relay")
    expect(relay.locator("input")).to_have_value("")
    expect(relay.get_by_role("link", name="List of chatmail relays")).to_have_attribute(
        "href", "https://chatmail.at/relays"
    )
    page.get_by_role("button", name="Back", exact=True).click()
    expect(page.get_by_role("heading", name="Set up your profile")).to_be_visible()


def test_configured_relay_is_shown_without_automatic_choice(page):
    page.route("**/config.json", lambda route: route.fulfill(json={"defaultRelay": "chat.example.org"}))
    set_passphrase(page)
    page.get_by_role("button", name="Create a new profile").click()
    expect(page.locator(".field", has_text="Chatmail relay").locator("input")).to_have_value("chat.example.org")
    expect(page.locator("form")).not_to_contain_text("server for your address is picked automatically")


def test_existing_profile_ways_explain_the_backup(page):
    set_passphrase(page)
    page.get_by_role("button", name="I already use Delta Chat").click()
    way = page.locator(".way")
    expect(way).to_contain_text("Settings → Chats and media → Export backup")
    expect(way).to_contain_text("could not read the messages of the other")
    expect(way.get_by_role("button", name="Import backup")).to_be_focused()
    scan = way.locator("details", has_text="Only for modified Delta Chat apps")
    expect(scan.locator("button")).to_be_hidden()
    scan.locator("summary").click()
    expect(scan.get_by_role("button", name="Scan QR from phone")).to_be_visible()
    expect(scan).to_contain_text("The official apps from the app stores cannot do this yet")

    page.get_by_role("button", name="Back", exact=True).click()
    page.get_by_role("button", name="My profile is in another browser").click()
    expect(way).to_contain_text("Settings → Transfer to another device")
    expect(way.get_by_role("button", name="Take over profile")).to_be_visible()
    way.locator("summary", has_text="No link? Use a backup file").click()
    expect(way).to_contain_text("Settings → Export backup")
    expect(way.get_by_role("button", name="Import backup")).to_be_visible()
    expect(way.get_by_role("button", name="Scan QR from phone")).to_have_count(0)
    expect(way).not_to_contain_text("current releases do not do yet")


def test_login_warns_about_addresses_in_use(page):
    set_passphrase(page)
    page.get_by_role("button", name="Log in with address and password").click()
    expect(page.locator("form")).to_contain_text("I already use Delta Chat")
    expect(page.locator(".field", has_text="E-mail address")).to_be_visible()
    expect(page.locator(".field", has_text="Password")).to_be_visible()
    expect(page.get_by_role("button", name="Log in")).to_be_visible()


def test_reload_and_back_keep_the_step(page):
    set_passphrase(page)
    page.get_by_role("button", name="My profile is in another browser").click()
    expect(page).to_have_url(re.compile(r"#setup=otherBrowser$"))
    page.reload()
    page.locator('input[type="password"]').fill(PASSPHRASE)
    page.get_by_role("button", name="Unlock").click()
    expect(page.get_by_role("heading", name="My profile is in another browser")).to_be_visible()

    page.go_back()
    expect(page.get_by_role("heading", name="Set up your profile")).to_be_visible()
    page.go_forward()
    expect(page.get_by_role("heading", name="My profile is in another browser")).to_be_visible()
    page.get_by_role("button", name="Back", exact=True).click()
    expect(page.get_by_role("heading", name="Set up your profile")).to_be_visible()
    expect(page).not_to_have_url(re.compile("#"))


def test_back_button_closes_the_scanner(page):
    set_passphrase(page)
    page.get_by_role("button", name="I already use Delta Chat").click()
    page.locator("summary", has_text="Transfer with a QR code").click()
    page.get_by_role("button", name="Scan QR from phone").click()
    expect(page.locator("dialog.scanner")).to_be_visible()
    page.go_back()
    expect(page.get_by_role("heading", name="Set up your profile")).to_be_visible()
    expect(page.locator("dialog[open]")).to_have_count(0)


def test_deleting_the_profile_closes_it_in_other_tabs(page):
    set_passphrase(page)
    expect(page.get_by_role("heading", name="Set up your profile")).to_be_visible()

    other = page.context.new_page()
    other.goto(URL)
    other.get_by_role("button", name="Forgot passphrase? Delete profile").click()
    other.locator("dialog").get_by_role("button", name="Delete").click()
    expect(other.get_by_label("Repeat passphrase")).to_be_visible()
    expect(page.get_by_label("Repeat passphrase")).to_be_visible()


def test_deleting_the_profile_waits_for_tabs_of_older_builds(page):
    set_passphrase(page)
    expect(page.get_by_role("heading", name="Set up your profile")).to_be_visible()
    page.reload()
    # Like an open tab of a build that does not close its connection on versionchange.
    page.evaluate("""() => new Promise(resolve => {
      const r = indexedDB.open('postmaennche');
      r.onsuccess = () => { window.oldTab = r.result; resolve(); };
    })""")
    page.get_by_role("button", name="Forgot passphrase? Delete profile").click()
    dialog = page.locator("dialog")
    dialog.get_by_role("button", name="Delete").click()
    expect(dialog).to_contain_text("still open in another tab")
    page.evaluate("() => window.oldTab.close()")
    expect(page.get_by_label("Repeat passphrase")).to_be_visible()


@pytest.mark.browser_context_args(locale="de-DE", viewport={"width": 360, "height": 740})
def test_step_buttons_fit_in_one_row_on_a_small_phone(page):
    set_passphrase(page, continue_label="Weiter")
    for way in (
        "Ich nutze Delta Chat schon",
        "Mein Profil ist in einem anderen Browser",
        "Mit Adresse und Passwort anmelden",
        "Neues Profil erstellen",
    ):
        page.get_by_role("button", name=way).click()
        buttons = page.locator(".step-actions button:visible")
        tops = {buttons.nth(i).bounding_box()["y"] for i in range(buttons.count())}
        assert len(tops) == 1, way
        page.get_by_role("button", name="Zurück").click()
