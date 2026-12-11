"""Relays that the server's bridge refuses, reached through a bridge on the user's computer."""

import json
import re
import secrets
import urllib.error
import urllib.request

import pytest
from playwright.sync_api import expect

from helpers import (
    LOCAL_BRIDGE_PORT,
    PASSPHRASE,
    RELAY,
    URL,
    connection_card,
    import_backup,
    reload_and_unlock,
    set_passphrase,
    skip_phone,
    start_local_bridge,
)


def refuse_test_relay(page, local_bridge=True):
    """The server's bridge claims to allow only another relay; the real one connects anywhere."""
    page.route("**/bridge/policy", lambda route: route.fulfill(json={"hosts": ["other.example.org"]}))
    page.route("**/config.json", lambda route: route.fulfill(json={"localBridge": local_bridge}))


def sockets_to_local_bridge(page):
    urls = []
    page.on("websocket", lambda ws: urls.append(ws.url))
    return lambda: [u for u in urls if u.startswith(f"ws://127.0.0.1:{LOCAL_BRIDGE_PORT}/") and f"host={RELAY}" in u]


def set_up_local_bridge(page, address):
    """The dialog takes the bridge as soon as it answers at the typed address."""
    page.get_by_role("button", name="Use a bridge on this computer").click()
    dialog = page.locator("dialog", has_text="Bridge on this computer")
    expect(dialog.locator(".local-bridge-watch")).to_have_text("Waiting for the bridge to start …")
    dialog.get_by_label("Address of the bridge").fill(address)
    return dialog


def test_local_bridge_serves_only_its_origin(local_bridge):
    def get(path, origin):
        req = urllib.request.Request(f"http://127.0.0.1:{LOCAL_BRIDGE_PORT}{path}", headers={"Origin": origin})
        return urllib.request.urlopen(req)

    with get("/policy", URL.rstrip("/")) as res:
        assert json.load(res) == {"hosts": [], "api": 2}
        assert res.headers["Access-Control-Allow-Origin"] == URL.rstrip("/")
    with get("/policy", "https://evil.example") as res:
        assert res.headers["Access-Control-Allow-Origin"] is None
    try:
        get("/", URL.rstrip("/"))
        raise AssertionError("the local bridge served a page")
    except urllib.error.HTTPError as e:
        assert e.code == 404


def test_login_through_the_local_bridge(page, local_bridge):
    refuse_test_relay(page)
    local_sockets = sockets_to_local_bridge(page)
    set_passphrase(page, connection=True)
    page.get_by_role("button", name="Log in with address and password").click()
    form = page.locator("form")
    addr = "".join(secrets.choice("abcdefghijklmnopqrstuvwxyz0123456789") for _ in range(9)) + f"@{RELAY}"
    form.locator(".field", has_text="E-mail address").locator("input").fill(addr)
    form.locator(".field", has_text="Password").locator("input").fill(secrets.token_urlsafe(16))
    page.get_by_role("button", name="Log in").click()
    expect(form.locator(".error")).to_contain_text(f"This server does not connect to {RELAY}.")

    dialog = set_up_local_bridge(page, "ws://127.0.0.1:9/")
    dialog.get_by_role("button", name="Check and use").click()
    expect(dialog.locator(".error")).to_contain_text("The bridge does not answer at ws://127.0.0.1:9/")
    dialog.get_by_label("Address of the bridge").fill(local_bridge)
    expect(dialog).to_be_hidden()
    skip_phone(page)
    expect(page.locator(".status.ok")).to_be_visible()
    assert local_sockets()

    page.get_by_role("button", name="Settings").first.click()
    settings = page.locator(".settings")
    expect(settings.locator(".relays li")).to_contain_text("Through the bridge on this computer.")
    expect(settings).to_contain_text(f"go through the bridge on this computer ({local_bridge})")
    expect(settings.get_by_role("button", name="Stop using it")).to_have_count(0)
    settings.get_by_role("button", name="Change bridge").click()
    change = page.locator("dialog", has_text="Bridge on this computer")
    page.wait_for_timeout(2500)
    expect(change).to_be_visible()
    change.get_by_role("button", name="Cancel").click()

    reload_and_unlock(page)
    expect(page.locator(".status.ok")).to_be_visible()

    page.unroute("**/bridge/policy")
    page.route("**/bridge/policy", lambda route: route.fulfill(json={"hosts": [RELAY]}))
    reload_and_unlock(page)
    page.get_by_role("button", name="Settings").first.click()
    expect(settings).to_contain_text(f"No relay needs the bridge on this computer ({local_bridge}) any more.")
    settings.get_by_role("button", name="Stop using it").click()
    expect(settings.locator(".local-bridge-status")).to_have_count(0)
    expect(settings.locator(".relays li")).not_to_contain_text("bridge on this computer")


def test_backup_import_through_the_local_bridge(page, local_bridge, make_account, tmp_path):
    phone = make_account("Alice Phone")
    phone.stop_io()
    phone.export_backup(str(tmp_path), "")
    phone.start_io()
    refuse_test_relay(page)
    local_sockets = sockets_to_local_bridge(page)
    set_passphrase(page, connection=True)
    import_backup(page, str(next(tmp_path.glob("*.tar"))))
    dialog = page.locator("dialog", has_text="Bridge on this computer")
    expect(dialog).to_contain_text(f"Your profile uses relays that this server does not connect to: {RELAY}.")
    dialog.get_by_label("Address of the bridge").fill(local_bridge)
    expect(dialog).to_be_hidden()
    expect(page.locator(".status.ok")).to_be_visible()
    assert local_sockets()


def test_backup_import_without_the_local_bridge(page, local_bridge, make_account, tmp_path):
    phone = make_account("Alice Phone")
    phone.stop_io()
    phone.export_backup(str(tmp_path), "")
    phone.start_io()
    refuse_test_relay(page)
    set_passphrase(page, connection=True)
    import_backup(page, str(next(tmp_path.glob("*.tar"))))
    page.locator("dialog", has_text="Bridge on this computer").get_by_role("button", name="Cancel").click()
    expect(page.locator(".way .error")).to_contain_text(f"This server does not connect to {RELAY}.")
    dialog = set_up_local_bridge(page, local_bridge)
    expect(dialog).to_be_hidden()
    expect(page.locator(".status.ok")).to_be_visible()


def test_without_local_bridges_nothing_is_offered(page):
    refuse_test_relay(page, local_bridge=False)
    page.goto(URL)
    expect(page.locator(".connection")).to_contain_text("Addresses @other.example.org work here.")
    expect(page.locator(".connection")).not_to_contain_text("this computer")
    set_passphrase(page, connection=True)
    page.get_by_role("button", name="Log in with address and password").click()
    form = page.locator("form")
    form.locator(".field", has_text="E-mail address").locator("input").fill(f"someone@{RELAY}")
    form.locator(".field", has_text="Password").locator("input").fill("secret")
    page.get_by_role("button", name="Log in").click()
    expect(form.locator(".error")).to_contain_text(f"This server does not connect to {RELAY}.")
    expect(page.get_by_role("button", name="Use a bridge on this computer")).to_have_count(0)


def test_setup_dialog_explains_each_system(page):
    refuse_test_relay(page)
    page.goto(URL)
    local = connection_card(page, "A completely different address")
    expect(local).to_contain_text("you start a small program on this computer")
    local.click()
    dialog = page.locator("dialog", has_text="Bridge on this computer")
    system = dialog.get_by_label("Your system")
    command = dialog.locator("code.command")
    origin = URL.rstrip("/")
    releases = "https://github.com/astehlik/postmaennche/releases/latest/download/"

    system.select_option("windows")
    expect(dialog.get_by_role("link", name="postmaennche-bridge-windows-x64.exe")).to_have_attribute(
        "href", releases + "postmaennche-bridge-windows-x64.exe"
    )
    expect(command).to_have_text(f'& "$HOME\\Downloads\\postmaennche-bridge-windows-x64.exe" --origin {origin}')
    expect(dialog).to_contain_text("Run anyway")

    system.select_option("macos-x64")
    expect(command).to_have_text(
        "cd ~/Downloads && chmod +x postmaennche-bridge-macos-x64 && xattr -c postmaennche-bridge-macos-x64"
        f" && ./postmaennche-bridge-macos-x64 --origin {origin}"
    )

    system.select_option("linux-arm64")
    expect(dialog.get_by_role("link", name="postmaennche-bridge-linux-arm64")).to_be_visible()

    dialog.get_by_label("Address of the bridge").fill("ws://127.0.0.1:9000/")
    system.select_option("docker")
    expect(dialog.get_by_role("link", name="postmaennche-bridge", exact=False)).to_have_count(0)
    expect(command).to_have_text(
        "docker run --rm -p 127.0.0.1:9000:9000 ghcr.io/astehlik/postmaennche-bridge:latest"
        f" --origin {origin} --host 0.0.0.0 --port 9000"
    )

    dialog.get_by_label("Start with this computer").check()
    expect(command).to_have_text(
        "docker run -d --restart unless-stopped -p 127.0.0.1:9000:9000 ghcr.io/astehlik/postmaennche-bridge:latest"
        f" --origin {origin} --host 0.0.0.0 --port 9000"
    )
    system.select_option("linux-x64")
    expect(command).to_have_text(
        "cd ~/Downloads && chmod +x postmaennche-bridge-linux-x64"
        f" && ./postmaennche-bridge-linux-x64 --origin {origin} --port 9000 --install"
    )
    expect(dialog).to_contain_text("The bridge then runs in the background and starts with your computer from now on.")


def refuse_test_relay_with_invite_signup(page):
    page.route("**/bridge/policy", lambda route: route.fulfill(json={"hosts": ["other.example.org"]}))
    page.route(
        "**/config.json",
        lambda route: route.fulfill(
            json={"defaultRelay": "other.example.org", "signup": "invite", "localBridge": True}
        ),
    )


def test_new_profile_on_another_relay_when_signup_needs_an_invite(page, local_bridge):
    refuse_test_relay_with_invite_signup(page)
    local_sockets = sockets_to_local_bridge(page)
    page.goto(URL)
    own = connection_card(page, "An address @other.example.org")
    expect(own).to_contain_text("A new address @other.example.org needs an invite link.")
    connection_card(page, "A completely different address").click()
    dialog = page.locator("dialog", has_text="Bridge on this computer")
    dialog.get_by_label("Address of the bridge").fill(local_bridge)
    expect(dialog).to_be_hidden()
    page.locator('input[type="password"]').nth(0).fill(PASSPHRASE)
    page.locator('input[type="password"]').nth(1).fill(PASSPHRASE)
    page.get_by_role("button", name="Continue").click()
    expect(page.locator(".connection-summary")).to_contain_text(
        f"Set up for other addresses, through the bridge on this computer ({local_bridge})."
    )
    page.get_by_role("button", name="Create a new profile").click()
    form = page.locator("form")
    form.locator(".field", has_text="Chatmail relay").locator("input").fill(RELAY)
    page.get_by_role("button", name="Create profile").click()
    skip_phone(page)
    expect(page.locator(".status.ok")).to_be_visible()
    assert local_sockets()


def test_notice_while_the_local_bridge_is_down(page):
    port = LOCAL_BRIDGE_PORT + 100
    address = f"ws://127.0.0.1:{port}/"
    proc = start_local_bridge(port)
    try:
        refuse_test_relay(page)
        set_passphrase(page, connection=True)
        page.get_by_role("button", name="Log in with address and password").click()
        form = page.locator("form")
        addr = "".join(secrets.choice("abcdefghijklmnopqrstuvwxyz0123456789") for _ in range(9)) + f"@{RELAY}"
        form.locator(".field", has_text="E-mail address").locator("input").fill(addr)
        form.locator(".field", has_text="Password").locator("input").fill(secrets.token_urlsafe(16))
        page.get_by_role("button", name="Log in").click()
        expect(set_up_local_bridge(page, address)).to_be_hidden()
        skip_phone(page)
        expect(page.locator(".status.ok")).to_be_visible()

        proc.terminate()
        proc.wait()
        notice = page.locator(".local-bridge-down", has_text="The bridge on this computer is not running.")
        expect(notice).to_contain_text(f"Messages to {addr} arrive only once it runs again.")
        notice.get_by_role("button", name="Start the bridge").click()
        dialog = page.locator("dialog", has_text="Bridge on this computer")
        expect(dialog.locator(".local-bridge-watch")).to_have_text("Waiting for the bridge to start …")
        proc = start_local_bridge(port)
        expect(dialog).to_be_hidden()
        expect(notice).to_be_hidden()
        expect(page.locator(".status.ok")).to_be_visible()
    finally:
        proc.terminate()
        proc.wait()


def test_too_old_local_bridge_is_refused(page, local_bridge):
    refuse_test_relay(page)
    old = f"http://127.0.0.1:{LOCAL_BRIDGE_PORT}/policy"
    page.route(old, lambda route: route.fulfill(json={"hosts": []}, headers={"Access-Control-Allow-Origin": "*"}))
    page.goto(URL)
    connection_card(page, "A completely different address").click()
    dialog = page.locator("dialog", has_text="Bridge on this computer")
    dialog.get_by_label("Address of the bridge").fill(local_bridge)
    expect(dialog.locator(".local-bridge-watch")).to_have_text(
        f"The bridge at {local_bridge} is too old for this version of Postmännche."
        " Download it again and start the new one."
    )
    dialog.get_by_role("button", name="Check and use").click()
    expect(dialog.locator(".error").last).to_contain_text("is too old")
    page.unroute(old)
    expect(dialog).to_be_hidden()
    expect(page.get_by_role("heading", name="Your mailbox key")).to_be_visible()
    page.get_by_role("button", name="Back", exact=True).click()
    expect(connection_card(page, "A completely different address")).to_be_visible()


def iroh_sockets_to_local_bridge(page):
    urls = []
    page.on("websocket", lambda ws: urls.append(ws.url))
    return lambda: [u for u in urls if u.startswith(f"ws://127.0.0.1:{LOCAL_BRIDGE_PORT}/relay?url=")]


@pytest.mark.local_relay
def test_transfer_by_link_through_the_local_bridge(page, browser, local_bridge):
    sent_through_bridge = iroh_sockets_to_local_bridge(page)
    test_new_profile_on_another_relay_when_signup_needs_an_invite(page, local_bridge)
    page.get_by_role("button", name="Settings").first.click()
    page.get_by_role("button", name="Transfer to another device").click()
    dialog = page.locator("dialog")
    link = dialog.get_by_label("Transfer link")
    expect(link).to_have_value(re.compile(r"#transfer=DCBACKUP.*127\.0\.0\.1%3A3340"))
    assert sent_through_bridge()

    other = browser.new_context().new_page()
    refuse_test_relay_with_invite_signup(other)
    received_through_bridge = iroh_sockets_to_local_bridge(other)
    other.goto(link.input_value())
    expect(other.locator(".connection .notice")).to_have_text(
        "The profile you are taking over uses 127.0.0.1, which this server does not connect to."
        " Set up the bridge on this computer for the transfer."
    )
    connection_card(other, "A completely different address").click()
    other.locator("dialog", has_text="Bridge on this computer").get_by_label("Address of the bridge").fill(local_bridge)
    other.locator('input[type="password"]').nth(0).fill(PASSPHRASE)
    other.locator('input[type="password"]').nth(1).fill(PASSPHRASE)
    other.get_by_role("button", name="Continue").click()
    expect(other.locator(".chatlist")).to_be_visible()
    expect(dialog.locator(".ok")).to_have_text("✓ The other device has your profile.")
    assert received_through_bridge()


def test_local_bridge_forwards_only_to_iroh_relays_on_port_443(page, local_bridge):
    page.goto(URL)
    close_code = """async ([port, url]) => await new Promise(resolve => {
        const ws = new WebSocket(`ws://127.0.0.1:${port}/relay?url=${encodeURIComponent(url)}`);
        ws.onclose = ev => resolve(ev.code);
    })"""
    for url in ["https://example.org:8443/", "http://example.org/", "https://10.0.0.1/"]:
        assert page.evaluate(close_code, [LOCAL_BRIDGE_PORT, url]) == 1008, url
    # Resolves to a private address, which the bridge refuses after the lookup.
    assert page.evaluate(close_code, [LOCAL_BRIDGE_PORT, "https://localhost/"]) == 1011
