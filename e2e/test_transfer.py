"""Delta Chat's "Add second device" between the web client and core over the relay's iroh relay.

Needs a deltachat-rpc-server with docs/upstream/0003-backup-transfer-relay.patch in
DC_RPC_SERVER and the `iroh` service of e2e/relay.
"""

import os

import pytest
from deltachat_rpc_client import DeltaChat, EventType
from playwright.sync_api import expect

from conftest import start_rpc
from helpers import (INVITE, PORT, RELAY, RELAY_IP, addr_of, capture_clipboard, configure, open_chat, own_addr, set_passphrase, transport,
                     wait_event, wait_own_msg, wait_text, web_send)

needs_patched_core = pytest.mark.skipif(not os.environ.get("DC_RPC_SERVER"), reason="needs a patched core in DC_RPC_SERVER")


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
    page.get_by_role("radio", name="I already use Delta Chat").check()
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
    page.locator(".field", has_text="Display name").locator("input").fill("Webby")
    page.locator(".field", has_text="Chatmail relay").locator("input").fill(RELAY)
    page.get_by_role("button", name="Create profile").click()
    capture_clipboard(page)
    page.get_by_role("button", name="Show the code for “Add as second device”").click()
    page.get_by_role("button", name="Copy code").click()
    qr = page.wait_for_function("window.copied").json_value()
    assert '"relay_url"' in qr and "127.0.0.1:3340" in qr, qr

    phone = DeltaChat(patched_rpc).add_account()
    patched_rpc.get_backup(phone.id, qr)
    expect(page.locator(".second-device .ok")).to_have_text("✓ Your phone has the profile.")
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
    page.get_by_role("radio", name="I already use Delta Chat").check()
    page.get_by_role("button", name="Scan QR from phone").click()
    with page.expect_websocket(lambda ws: ws.url == f"ws://localhost:{PORT}/relay"):
        page.get_by_label("QR code text").fill(qr)
    assert page.evaluate("window.cspBlocked") == []
