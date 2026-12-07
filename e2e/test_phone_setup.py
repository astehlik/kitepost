"""The wizard that brings a new profile to the phone, or skips it."""

import re

import pytest
from playwright.sync_api import expect

from helpers import INVITE, IPHONE, PASSPHRASE, set_passphrase, submit_new_profile


def back(page):
    page.get_by_role("button", name="Back", exact=True).click()


def assert_left_of(dismiss, action):
    """Leaving sits at the left edge, the action at the right one."""
    a, b = dismiss.bounding_box(), action.bounding_box()
    assert a["x"] + a["width"] < b["x"], (a, b)


def new_profile(page):
    set_passphrase(page)
    submit_new_profile(page)
    expect(page.get_by_role("heading", name="Use it on your phone too")).to_be_visible()
    expect(page.get_by_text("Do you already have Delta Chat on your phone?")).to_be_visible()


def export(page):
    page.locator(".phone-wizard").get_by_role("button", name="Export", exact=True).click()
    with page.expect_download():
        page.locator("dialog").get_by_role("button", name="Download").click()


def test_wizard_steps_and_skip(page):
    new_profile(page)
    expect(page.get_by_role("button", name="Continue")).to_have_count(0)

    page.get_by_role("button", name="Not yet").click()
    expect(page.get_by_text("Step 1 of 3: Install Delta Chat")).to_be_visible()
    expect(page.locator(".phone-wizard .qr")).to_have_attribute("data-text", "https://get.delta.chat")
    page.get_by_role("button", name="Installed", exact=True).click()
    expect(page.get_by_text("Step 2 of 3: Save the profile on your phone")).to_be_visible()
    back(page)
    back(page)

    page.get_by_role("button", name="Installed, not set up yet").click()
    expect(page.get_by_text("Step 1 of 2: Save the profile on your phone")).to_be_visible()
    back(page)

    page.get_by_role("button", name="Yes, I already chat there").click()
    page.get_by_role("button", name="Only connect as contacts").click()
    expect(page.get_by_label("Invite link")).to_have_value(re.compile(r".+"))
    back(page)
    back(page)

    page.get_by_role("button", name="I don't want to use it on my phone").click()
    expect(page.get_by_role("heading", name="Back up your profile")).to_be_visible()
    later = page.get_by_role("button", name="Later")
    export = page.get_by_role("button", name="Export backup")
    assert_left_of(later, export)
    export.click()
    dialog = page.locator("dialog")
    assert_left_of(dialog.get_by_role("button", name="Cancel"), dialog.get_by_role("button", name="Download"))
    dialog.get_by_role("button", name="Cancel").click()
    later.click()
    expect(page.locator(".chatlist")).to_be_visible()

    page.get_by_role("button", name="Settings").first.click()
    page.get_by_role("button", name="Set up phone").click()
    dialog = page.locator("dialog")
    expect(dialog.get_by_role("button", name="Not yet")).to_be_visible()
    expect(dialog.get_by_role("button", name="I don't want to use it on my phone")).to_have_count(0)


def test_wizard_without_invite_service_exports_a_backup(page):
    new_profile(page)
    page.get_by_role("button", name="Not yet").click()
    page.get_by_role("button", name="Installed", exact=True).click()
    export(page)
    restore = page.locator(".phone-wizard")
    expect(restore).to_contain_text("Step 3 of 3: Restore it in Delta Chat")
    expect(restore).to_contain_text("“I already have a profile” → “Restore from backup”")
    expect(restore).not_to_contain_text("add a new profile")
    page.get_by_role("button", name="Continue").click()
    expect(page.locator(".chatlist")).to_be_visible()


@pytest.mark.local_relay
def test_wizard_goes_on_without_noticing_the_phone(page):
    page.route("**/config.json", lambda route: route.fulfill(json={"handoffUrl": INVITE}))
    new_profile(page)
    page.get_by_role("button", name="Installed, not set up yet").click()
    expect(page.locator(".phone-setup .qr")).to_be_visible()
    page.get_by_role("button", name="Saved", exact=True).click()
    expect(page.get_by_text("Step 2 of 2: Restore it in Delta Chat")).to_be_visible()


@pytest.mark.local_relay
def test_second_device_code_has_no_saved_file_button(page):
    page.route("**/config.json", lambda route: route.fulfill(json={"handoffUrl": INVITE}))
    new_profile(page)
    page.get_by_role("button", name="Installed, not set up yet").click()
    expect(page.get_by_role("button", name="Saved", exact=True)).to_be_visible()
    second = page.locator("details", has_text="Only for modified Delta Chat apps")
    expect(second.get_by_role("button", name="Show the code for “Add as second device”")).to_be_hidden()
    second.locator("summary").click()
    expect(second).to_contain_text("The official apps from the app stores cannot do this yet")
    page.get_by_role("button", name="Show the code for “Add as second device”").click()
    expect(page.get_by_role("button", name="Copy code")).to_be_visible()
    expect(page.get_by_role("button", name="Saved", exact=True)).to_have_count(0)
    expect(page.get_by_text("Save profile file")).to_be_hidden()


@pytest.mark.local_relay
def test_wizard_adds_the_profile_through_the_handoff(page, context):
    page.route("**/config.json", lambda route: route.fulfill(json={"handoffUrl": INVITE}))
    uploads = []
    page.on("request", lambda r: uploads.append(r.url) if r.method == "POST" and r.url.startswith(INVITE) else None)
    new_profile(page)
    page.wait_for_timeout(500)
    assert not uploads, uploads

    page.get_by_role("button", name="Yes, I already chat there").click()
    page.get_by_role("button", name="Add this profile").click()
    expect(page.get_by_text("Step 1 of 2: Save the profile on your phone")).to_be_visible()
    url = page.locator(".phone-setup .qr").get_attribute("data-text")

    phone = context.new_page()
    phone.goto(url)
    expect(phone.get_by_role("heading", name="Install Delta Chat")).to_have_count(0)
    with phone.expect_download():
        phone.get_by_role("button", name="Save profile file").click()

    restore = page.locator(".phone-wizard")
    expect(restore).to_contain_text("Step 2 of 2: Restore it in Delta Chat")
    expect(restore).to_contain_text("add a new profile")
    page.get_by_role("button", name="Continue").click()
    expect(page.locator(".chatlist")).to_be_visible()


def test_wizard_replaces_the_profile_with_the_phones(page):
    new_profile(page)
    page.get_by_role("button", name="Yes, I already chat there").click()
    page.get_by_role("button", name="Use the phone's profile instead").click()
    expect(page.locator(".phone-wizard")).to_contain_text("Settings → Chats and media → Export backup")
    page.get_by_role("button", name="Delete profile").click()
    page.locator("dialog").get_by_role("button", name="Delete").click()

    expect(page.get_by_label("Repeat passphrase")).to_be_visible()
    page.locator('input[type="password"]').nth(0).fill(PASSPHRASE)
    page.locator('input[type="password"]').nth(1).fill(PASSPHRASE)
    page.get_by_role("button", name="Continue").click()
    expect(page.get_by_role("heading", name="I already use Delta Chat")).to_be_visible()
    expect(page.get_by_role("button", name="Import backup")).to_be_visible()


def test_settings_replace_the_profile_with_the_phones(page):
    new_profile(page)
    page.get_by_role("button", name="I don't want to use it on my phone").click()
    page.get_by_role("button", name="Later").click()
    expect(page.locator(".status.ok")).to_be_visible()
    page.get_by_role("button", name="Settings").first.click()
    page.get_by_role("button", name="Set up phone").click()
    dialog = page.locator("dialog")
    dialog.get_by_role("button", name="Yes, I already chat there").click()
    dialog.get_by_role("button", name="Use the phone's profile instead").click()
    dialog.get_by_role("button", name="Delete profile").click()
    page.locator("dialog").last.get_by_role("button", name="Delete").click()
    expect(page.get_by_label("Repeat passphrase")).to_be_visible()


@pytest.mark.local_relay
@pytest.mark.browser_context_args(user_agent=IPHONE)
def test_wizard_on_a_phone_links_instead_of_showing_codes(page):
    page.route("**/config.json", lambda route: route.fulfill(json={"handoffUrl": INVITE}))
    set_passphrase(page)
    submit_new_profile(page)
    expect(page.get_by_text("Do you already have Delta Chat on this phone?")).to_be_visible()

    page.get_by_role("button", name="Not yet").click()
    expect(page.get_by_role("link", name="Install Delta Chat")).to_have_attribute("href", "https://get.delta.chat")
    expect(page.locator(".phone-wizard .qr")).to_have_count(0)
    page.get_by_role("button", name="Installed", exact=True).click()
    expect(page.locator(".phone-wizard")).to_contain_text("the file is saved in the downloads of this phone")
    expect(page.locator(".phone-setup")).to_have_count(0)
    back(page)
    back(page)

    page.get_by_role("button", name="Yes, I already chat there").click()
    page.get_by_role("button", name="Only connect as contacts").click()
    expect(page.get_by_role("link", name="Open in Delta Chat")).to_have_attribute(
        "href", re.compile(r"^https://i\.delta\.chat/#")
    )
    expect(page.locator(".phone-wizard .primary")).to_have_text(["Open in Delta Chat"])
    expect(page.locator(".phone-wizard .qr")).to_have_count(0)
