"""Delta Chat's "Add second device" over the relay's iroh relay, between browsers and with core.

The tests with core need a deltachat-rpc-server with docs/upstream/0003-backup-transfer-relay.patch
in DC_RPC_SERVER; all need the `iroh` service of e2e/relay.
"""

import os
import re

import pytest
from conftest import start_rpc
from deltachat_rpc_client import DeltaChat, EventType
from playwright.sync_api import expect

from helpers import (
    INVITE,
    PASSPHRASE,
    PORT,
    RELAY_IP,
    URL,
    addr_of,
    capture_clipboard,
    configure,
    open_chat,
    own_addr,
    reload_and_unlock,
    set_passphrase,
    skip_phone,
    submit_new_profile,
    transport,
    wait_event,
    wait_own_msg,
    wait_text,
    web_send,
)

needs_patched_core = pytest.mark.skipif(
    not os.environ.get("DC_RPC_SERVER"), reason="needs a patched core in DC_RPC_SERVER"
)


@pytest.fixture
def patched_rpc():
    tmp, rpc = start_rpc(os.environ["DC_RPC_SERVER"])
    yield rpc
    rpc.close()
    tmp.cleanup()


@pytest.mark.local_relay
@needs_patched_core
def test_second_device_by_qr(page, patched_rpc):
    dc = DeltaChat(patched_rpc)
    phone = configure(dc.add_account(), "Alice Phone")
    bob = configure(dc.add_account(), "Bob")
    bob.secure_join(phone.get_qr_code())
    wait_event(phone, EventType.SECUREJOIN_INVITER_PROGRESS, lambda e: e.progress == 1000)
    phone.get_contact_by_addr(addr_of(bob)).create_chat().send_text("before the transfer")
    bob_chat = bob.get_chat_by_id(wait_text(bob, "before the transfer").chat_id)

    provided = patched_rpc.provide_backup.future(phone.id)
    qr = patched_rpc.get_backup_qr(phone.id)
    assert '"relay_url"' in qr and "127.0.0.1:3340" in qr, f"QR code has no relay: {qr}"

    # Headless Chromium has no camera, so the code is pasted.
    set_passphrase(page)
    page.get_by_role("button", name="I already use Delta Chat").click()
    page.locator("summary", has_text="Transfer with a QR code").click()
    page.get_by_role("button", name="Scan QR from phone").click()
    page.get_by_label("QR code text").fill(qr)
    expect(page.locator(".status.ok")).to_be_visible()
    provided()

    open_chat(page, "Bob")
    expect(page.locator(".msg.out", has_text="before the transfer")).to_be_visible()
    web_send(page, "after the transfer")
    assert wait_text(bob, "after the transfer").chat_id == bob_chat.id


@pytest.mark.local_relay
@needs_patched_core
def test_second_device_from_the_web(page, patched_rpc):
    page.route("**/config.json", lambda route: route.fulfill(json={"handoffUrl": INVITE}))
    set_passphrase(page)
    submit_new_profile(page)
    page.get_by_role("button", name="Installed, not set up yet").click()
    capture_clipboard(page)
    page.locator("summary", has_text="add as second device").click()
    page.get_by_role("button", name="Show the code for “Add as second device”").click()
    page.get_by_role("button", name="Copy code").click()
    qr = page.wait_for_function("window.copied").json_value()
    assert '"relay_url"' in qr and "127.0.0.1:3340" in qr, qr

    phone = DeltaChat(patched_rpc).add_account()
    patched_rpc.get_backup(phone.id, qr)
    expect(page.locator(".phone-wizard .ok")).to_have_text("✓ Your phone has the profile.")
    page.get_by_role("button", name="Continue").click()
    login = phone.list_transports()[0]
    assert login["addr"] == own_addr(page), login
    if RELAY_IP:
        phone.add_or_update_transport(transport(login["addr"], login["password"]))
    phone.start_io()
    try:
        saved = phone.get_contact_by_id(1).create_chat()
        open_chat(page, "Saved messages")
        web_send(page, "note from the browser")
        assert wait_own_msg(phone, "note from the browser").chat_id == saved.id
    finally:
        phone.stop_io()


def test_relay_on_the_app_origin_passes_the_csp(page):
    # Core puts the relay into the QR code as iroh's RelayUrl, which appends a dot to the hostname.
    page.add_init_script("""
        window.cspBlocked = [];
        document.addEventListener('securitypolicyviolation', e => window.cspBlocked.push(e.blockedURI));
    """)
    origin = f"http://localhost:{PORT}"
    node_id = "d75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a"
    qr = f'DCBACKUP5:token&{{"node_id":"{node_id}","relay_url":"http://localhost.:{PORT}/","direct_addresses":[]}}'
    set_passphrase(page, f"{origin}/")
    page.get_by_role("button", name="I already use Delta Chat").click()
    page.locator("summary", has_text="Transfer with a QR code").click()
    page.get_by_role("button", name="Scan QR from phone").click()
    with page.expect_websocket(lambda ws: ws.url == f"ws://localhost:{PORT}/relay"):
        page.get_by_label("QR code text").fill(qr)
    assert page.evaluate("window.cspBlocked") == []


def offer_transfer(page):
    """Creates a profile and opens the transfer dialog; returns the dialog."""
    set_passphrase(page)
    submit_new_profile(page)
    skip_phone(page)
    page.get_by_role("button", name="Settings").first.click()
    page.get_by_role("button", name="Transfer to another device").click()
    dialog = page.locator("dialog")
    expect(dialog.get_by_label("Transfer link")).to_have_value(re.compile(r"#transfer=DCBACKUP"))
    return dialog


@pytest.mark.local_relay
def test_transfer_between_browsers_by_link(page, browser):
    dialog = offer_transfer(page)
    link = dialog.get_by_label("Transfer link").input_value()
    assert link.startswith(URL + "#transfer="), link
    addr = page.locator(".profile-info small", has_text="Address:").inner_text()

    other = browser.new_context().new_page()
    other.goto(link)
    expect(other.locator(".notice")).to_contain_text("your profile is taken over")
    other.locator('input[type="password"]').nth(0).fill(PASSPHRASE)
    other.locator('input[type="password"]').nth(1).fill(PASSPHRASE)
    other.get_by_role("button", name="Continue").click()
    expect(other.locator(".chatlist")).to_be_visible()
    expect(dialog.locator(".ok")).to_have_text("✓ The other device has your profile.")
    other.get_by_role("button", name="Settings").first.click()
    expect(other.locator(".profile-info small", has_text="Address:")).to_have_text(addr)


@pytest.mark.local_relay
def test_transfer_by_code_to_another_instance(page, browser):
    dialog = offer_transfer(page)
    instance = dialog.locator(".field", has_text="Web address").locator("input")
    expect(instance).to_have_value(URL)
    expect(dialog.locator(".warning")).to_be_hidden()
    instance.fill("http://postmaennche.example.org/app/")
    expect(dialog.locator(".transfer-code .error")).to_contain_text("https://")
    instance.fill("https://postmaennche.example.org/app")
    expect(dialog.get_by_label("Transfer link")).to_have_value(
        re.compile(r"^https://postmaennche\.example\.org/app/#transfer=DCBACKUP")
    )
    expect(dialog.locator(".warning")).to_contain_text("operator you trust")
    capture_clipboard(page)
    dialog.get_by_role("button", name="Copy code only").click()
    code = page.wait_for_function("window.copied").json_value()
    assert code.startswith("DCBACKUP"), code

    other = browser.new_context().new_page()
    set_passphrase(other)
    other.get_by_role("button", name="My profile is in another browser").click()
    field = other.get_by_label("Link or code from the other browser")
    field.fill("https://i.delta.chat/#nothing")
    other.get_by_role("button", name="Take over profile").click()
    expect(other.locator(".way .error")).to_contain_text("not a transfer link")
    field.fill(code)
    other.get_by_role("button", name="Take over profile").click()
    expect(other.locator(".chatlist")).to_be_visible()
    expect(dialog.locator(".ok")).to_be_visible()

    reload_and_unlock(page)
    page.get_by_role("button", name="Settings").first.click()
    page.get_by_role("button", name="Transfer to another device").click()
    expect(page.locator("dialog").locator(".field", has_text="Web address").locator("input")).to_have_value(
        "https://postmaennche.example.org/app"
    )


def test_transfer_link_in_a_browser_with_a_profile(page):
    set_passphrase(page)
    submit_new_profile(page)
    skip_phone(page)
    page.goto(URL + "?reload#transfer=DCBACKUP5%3Ax")
    page.locator('input[type="password"]').fill(PASSPHRASE)
    page.get_by_role("button", name="Unlock").click()
    expect(page.locator("dialog")).to_contain_text("already has a profile")
    expect(page.locator(".chatlist")).to_be_visible()


@pytest.mark.local_relay
def test_transfer_link_opened_in_a_tab_in_the_setup(page, browser):
    dialog = offer_transfer(page)
    link = dialog.get_by_label("Transfer link").input_value()

    other = browser.new_context().new_page()
    set_passphrase(other)
    expect(other.get_by_role("button", name="My profile is in another browser")).to_be_visible()
    # Only the fragment changes, so the browser does not load the page again by itself.
    other.goto(link)
    other.locator('input[type="password"]').fill(PASSPHRASE)
    other.get_by_role("button", name="Unlock").click()
    expect(other.locator(".chatlist")).to_be_visible()
    expect(dialog.locator(".ok")).to_have_text("✓ The other device has your profile.")


@pytest.mark.local_relay
def test_sender_explains_an_iroh_relay_outside_the_csp(page):
    def without_iroh_relay(route):
        if route.request.resource_type != "document":
            return route.fallback()
        res = route.fetch()
        csp = re.sub(r"connect-src [^;]*", "connect-src 'self'", res.headers["content-security-policy"])
        route.fulfill(response=res, headers={**res.headers, "content-security-policy": csp})

    page.route("**/*", without_iroh_relay)
    # Chromium treats a fulfilled document as public and blocks its connections to 127.0.0.1 otherwise.
    page.context.grant_permissions(["local-network-access"])
    set_passphrase(page)
    submit_new_profile(page)
    skip_phone(page)
    page.get_by_role("button", name="Settings").first.click()
    page.get_by_role("button", name="Transfer to another device").click()
    expect(page.locator(".transfer > .error")).to_have_text(
        "This server does not allow connections to 127.0.0.1:3340, which the transfer goes through."
        " Export a backup instead and import it on the other device."
    )
    expect(page.get_by_label("Transfer link")).to_be_hidden()
