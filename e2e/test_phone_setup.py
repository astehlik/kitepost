"""The wizard that brings a new profile to the phone, or skips it."""

import re

import pytest
from playwright.sync_api import expect

from helpers import INVITE, set_passphrase, submit_new_profile


def back(page):
    page.get_by_role("button", name="Back", exact=True).click()


def test_wizard_without_invite_service(page):
    set_passphrase(page)
    submit_new_profile(page)
    expect(page.get_by_role("heading", name="Use it on your phone too")).to_be_visible()
    expect(page.get_by_text("Do you already have Delta Chat on your phone?")).to_be_visible()
    expect(page.get_by_role("button", name="Continue")).to_have_count(0)

    page.get_by_role("button", name="Not yet").click()
    expect(page.get_by_text("Install Delta Chat from get.delta.chat")).to_be_visible()
    expect(page.get_by_role("button", name="Export backup")).to_be_visible()
    expect(page.locator(".phone-setup")).to_have_count(0)
    back(page)
    page.get_by_role("button", name="Installed, without a profile").click()
    expect(page.get_by_text("Restore from backup")).to_be_visible()
    expect(page.get_by_text("get.delta.chat")).to_have_count(0)
    back(page)

    page.get_by_role("button", name="Yes, with its own profile").click()
    page.get_by_role("button", name="Add this profile").click()
    expect(page.locator(".notice")).to_contain_text("add a new profile")
    back(page)
    page.get_by_role("button", name="Only connect as contacts").click()
    expect(page.get_by_label("Invite link")).to_have_value(re.compile(r".+"))
    back(page)
    back(page)

    page.get_by_role("button", name="I don't want to use it on my phone").click()
    expect(page.get_by_role("heading", name="Back up your profile")).to_be_visible()
    page.get_by_role("button", name="Later").click()
    expect(page.locator(".chatlist")).to_be_visible()

    page.get_by_role("button", name="Settings").first.click()
    page.get_by_role("button", name="Set up phone").click()
    dialog = page.locator("dialog")
    expect(dialog.get_by_role("button", name="Not yet")).to_be_visible()
    expect(dialog.get_by_role("button", name="I don't want to use it on my phone")).to_have_count(0)


@pytest.mark.local_relay
def test_wizard_creates_the_code_only_when_asked(page):
    page.route("**/config.json", lambda route: route.fulfill(json={"handoffUrl": INVITE}))
    uploads = []
    page.on("request", lambda r: uploads.append(r.url) if r.method == "POST" and r.url.startswith(INVITE) else None)
    set_passphrase(page)
    submit_new_profile(page)
    expect(page.get_by_text("Do you already have Delta Chat on your phone?")).to_be_visible()
    page.wait_for_timeout(500)
    assert not uploads, uploads

    page.get_by_role("button", name="Installed, without a profile").click()
    expect(page.locator(".notice")).to_contain_text("skip “Install Delta Chat”")
    expect(page.locator(".phone-setup svg")).to_be_visible()
    back(page)
    page.get_by_role("button", name="Yes, with its own profile").click()
    page.get_by_role("button", name="Add this profile").click()
    expect(page.locator(".notice")).to_contain_text("add a new profile")
    expect(page.locator(".phone-setup svg")).to_be_visible()
    page.get_by_role("button", name="Continue").click()
    expect(page.get_by_role("heading", name="Back up your profile")).to_be_visible()
