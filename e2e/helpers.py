import base64
import imaplib
import os
import re
import secrets
import ssl
import struct
import subprocess
import time
import urllib.request
import zlib
from collections import deque
from pathlib import Path
from queue import Empty

from deltachat_rpc_client import EventType
from deltachat_rpc_client._utils import AttrDict
from playwright.sync_api import Page, expect

ROOT = Path(__file__).resolve().parent.parent
# The local relay from e2e/relay by default; RELAY=nine.testrun.org RELAY_IP= for a public one.
RELAY = os.environ.get("RELAY", "_chatmail.test")
RELAY_IP = os.environ.get("RELAY_IP", "172.30.99.10")
# Each pytest-xdist worker (gw0, gw1, ...) serves the web client through its own bridge.
PORT = 8099 + int(os.environ.get("PYTEST_XDIST_WORKER", "gw0")[2:])
URL = f"http://127.0.0.1:{PORT}/"
# The bridge a user would start on their computer, see the local_bridge fixture.
LOCAL_BRIDGE_PORT = 8300 + int(os.environ.get("PYTEST_XDIST_WORKER", "gw0")[2:])
# APP_URL of the invite service in e2e/relay/compose.yaml.
INVITE_APP_URL = "http://127.0.0.1:8080/"
INVITE = "http://127.0.0.1:8084/"
ADMIN_TOKEN = "test-admin-token-0123456789abcdef"
PASSPHRASE = "correct horse battery"
IPHONE = (
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) "
    "Version/18.0 Mobile/15E148 Safari/604.1"
)
# Locally the slowest test takes about 5 s; these leave room for slower CI runners.
TIMEOUT = 15_000
EVENT_TIMEOUT = 30
PNG = base64.b64decode(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYPj/HwADAgH/eL9GtQAAAABJRU5ErkJggg=="
)
# Half a second of 32x24 VP8 video.
WEBM = base64.b64decode(
    "GkXfo59ChoEBQveBAULygQRC84EIQoKEd2VibUKHgQJChYECGFOAZwEAAAAAAAI7EU2bdLpNu4tTq4QVSalmU6yBoU27i1OrhBZU"
    "rmtTrIHWTbuMU6uEElTDZ1OsggEyTbuMU6uEHFO7a1OsggIl7AEAAAAAAABZAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"
    "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAVSalmsCrXsYMPQkBNgIxM"
    "YXZmNjMuMS4xMDJXQYxMYXZmNjMuMS4xMDJEiYhAgsAAAAAAABZUrmvXrgEAAAAAAABO14EBc8WI/REmj6079dScgQAitZyDdW5k"
    "iIEAhoVWX1ZQOIOBASPjg4QL68IA4JCwgSC6gRiagQJVsIRVuYEBVe6BAOwBAAAAAAAAAgAAElTDZ/pzc59jwIBnyJlFo4dFTkNP"
    "REVSRIeMTGF2ZjYzLjEuMTAyc3PVY8CLY8WI/REmj6079dRnyKBFo4dFTkNPREVSRIeTTGF2YzYzLjEuMTAyIGxpYnZweGfIoUWj"
    "iERVUkFUSU9ORIeTMDA6MDA6MDAuNjAwMDAwMDAwAB9DtnXv54EAo7yBAACA0AIAnQEqIAAYAABHCIWFiIWEiAICAnWqA/gCCCEp"
    "nnD++2iX/z0zXmD/Jz/9uR/tyP9uR/+2wgCjlYEAyACxAQABEBAAGAAYWC/0AAhwAKOVgQGQALEBAAEQEAAYABhYL/QACHAAHFO7"
    "a5G7j7OBALeK94EB8YIBsfCBAw=="
)


def solid_png(width, height):
    def chunk(kind, data):
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))

    rows = b"".join(b"\x00" + b"\x40\x80\xc0" * width for _ in range(height))
    return (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0))
        + chunk(b"IDAT", zlib.compress(rows))
        + chunk(b"IEND", b"")
    )


def wait_msg_state(acc, msg_id, state, timeout=60):
    """Waits for a core message's state; on timeout reports the account's last events, e.g. ignored receipts."""
    deadline = time.monotonic() + timeout
    queue = acc._rpc.get_queue(acc.id)
    seen = deque(maxlen=80)
    while (current := acc.get_message_by_id(msg_id).get_snapshot().state) != state:
        if time.monotonic() > deadline:
            log = "\n".join(seen) or "(none)"
            raise AssertionError(f"message {msg_id} of account {acc.id} stayed in state {current}, last events:\n{log}")
        try:
            while True:
                ev = AttrDict(queue.get_nowait())
                seen.append(
                    f"{time.strftime('%H:%M:%S')} {ev.kind} "
                    + " ".join(f"{k}={v}" for k, v in ev.items() if k != "kind")
                )
        except Empty:
            pass
        time.sleep(0.5)


def wait_event(acc, kind, pred=lambda e: True, timeout=EVENT_TIMEOUT):
    """Like `acc.wait_for_event()` with a timeout that reports the account's last events."""
    deadline = time.monotonic() + timeout
    queue = acc._rpc.get_queue(acc.id)
    seen = deque(maxlen=60)
    while True:
        try:
            ev = AttrDict(queue.get(timeout=max(0, deadline - time.monotonic())))
        except Empty:
            log = "\n".join(seen) or "(none)"
            raise TimeoutError(
                f"no {kind} matching the condition on account {acc.id} within {timeout} s, last events:\n{log}"
            ) from None
        if ev.kind == kind and pred(ev):
            return ev
        seen.append(
            f"{time.strftime('%H:%M:%S')} {ev.kind} " + " ".join(f"{k}={v}" for k, v in ev.items() if k != "kind")
        )


def wait_text(acc, text, timeout=EVENT_TIMEOUT):
    """Waits for an incoming message with `text`, skipping others."""
    snap = lambda e: acc.get_message_by_id(e.msg_id).get_snapshot()
    return snap(wait_event(acc, EventType.INCOMING_MSG, lambda e: snap(e).text == text, timeout))


def wait_own_msg(acc, text, timeout=EVENT_TIMEOUT):
    """Waits until a message with `text` sent from another device shows up as outgoing."""

    def own(e):
        if not e.msg_id:
            return False
        s = acc.get_message_by_id(e.msg_id).get_snapshot()
        return s.text == text and s.from_id == 1

    return acc.get_message_by_id(wait_event(acc, EventType.MSGS_CHANGED, own, timeout).msg_id).get_snapshot()


def addr_of(acc):
    return acc.list_transports()[0]["addr"]


def transport(addr, password):
    """Login data that reaches the local relay, which has no public DNS."""
    return {
        "addr": addr,
        "password": password,
        "imapServer": RELAY_IP,
        "imapPort": 993,
        "imapSecurity": "ssl",
        "smtpServer": RELAY_IP,
        "smtpPort": 465,
        "smtpSecurity": "ssl",
        "certificateChecks": "acceptInvalidCertificates",
    }


def turn_server(acc):
    """The TURN server the relay announces to `acc` in IMAP METADATA, as an RTCIceServer."""
    login = acc.list_transports()[0]
    tls = ssl.create_default_context()
    tls.check_hostname = False
    tls.verify_mode = ssl.CERT_NONE
    with imaplib.IMAP4_SSL(RELAY_IP or RELAY, 993, ssl_context=tls) as imap:
        imap.login(login["addr"], login["password"])
        imap.xatom("GETMETADATA", '""', "/shared/vendor/deltachat/turn")
        value = imap.untagged_responses["METADATA"][0][1].decode()
    host, port, username, credential = value.split(":", 3)
    return {"urls": [f"turn:{host}:{port}"], "username": username, "credential": credential}


def configure(acc, name):
    acc.set_config("displayname", name)
    if RELAY_IP:
        local = "".join(secrets.choice("abcdefghijklmnopqrstuvwxyz0123456789") for _ in range(9))
        acc.add_or_update_transport(transport(f"{local}@{RELAY}", secrets.token_urlsafe(16)))
    else:
        acc.add_transport_from_qr(f"dcaccount:{RELAY}")
    acc.start_io()
    # Core skips mail that is already in INBOX when it selects the folder for the first time.
    wait_event(acc, EventType.IMAP_INBOX_IDLE)
    return acc


def mailbox_size(addr):
    """Number of mails in the INBOX of `addr` on the local relay."""
    out = subprocess.run(
        [
            "docker",
            "exec",
            "postmaennche-test-chatmail",
            "sh",
            "-c",
            f"ls /home/vmail/mail/{RELAY}/{addr}/cur /home/vmail/mail/{RELAY}/{addr}/new | grep -c .",
        ],
        capture_output=True,
        text=True,
        check=False,
    )
    return int(out.stdout.strip() or 0)


def relay_exec(*cmd):
    subprocess.run(["docker", "exec", "postmaennche-test-chatmail", *cmd], check=True)


def connection_card(page: Page, title: str):
    return page.locator(".connection .way-option", has_text=title)


def set_passphrase(page: Page, url=URL, continue_label="Continue", connection: bool | str = False):
    """Sets the passphrase of a new profile; with `connection` after the card of that title, or the first choice."""
    page.goto(url)
    if isinstance(connection, str):
        connection_card(page, connection).click()
    elif connection:
        page.locator(".connection :is(.way-go, .step-forward button)").first.click()
    page.locator('input[type="password"]').nth(0).fill(PASSPHRASE)
    page.locator('input[type="password"]').nth(1).fill(PASSPHRASE)
    page.get_by_role("button", name=continue_label).click()


def reload_and_unlock(page: Page, stay_unlocked=False):
    """Reloads the web client and unlocks the profile with the test passphrase."""
    page.reload()
    page.locator('input[type="password"]').fill(PASSPHRASE)
    if stay_unlocked:
        page.get_by_label("Stay unlocked in this browser").check()
    page.get_by_role("button", name="Unlock").click()
    expect(page.locator(".chatlist")).to_be_visible()


def import_backup(page: Page, path, way="I already use Delta Chat"):
    """Imports a backup file from the start page."""
    page.get_by_role("button", name=way).click()
    page.locator('.way input[type="file"]').set_input_files(path)


def submit_new_profile(page: Page, name="Webby"):
    """Creates a new profile on the test relay from the start page."""
    page.get_by_role("button", name="Create a new profile").click()
    page.locator(".field", has_text="Display name").locator("input").fill(name)
    page.locator(".field", has_text="Chatmail relay").locator("input").fill(RELAY)
    page.get_by_role("button", name="Create profile").click()


def skip_phone(page: Page):
    """Skips the phone after setup and the backup reminder that follows."""
    page.get_by_role("button", name="I don't want to use it on my phone").click()
    page.get_by_role("button", name="Later").click()


def create_profile(page: Page, phone, name="Webby"):
    """Creates a web profile and connects it to `phone` via the QR code shown after setup."""
    set_passphrase(page)
    submit_new_profile(page, name)
    expect(page.get_by_role("heading", name="Use it on your phone too")).to_be_visible()
    page.get_by_role("button", name="Yes, I already chat there").click()
    page.get_by_role("button", name="Only connect as contacts").click()
    phone.secure_join(page.get_by_label("Invite link").input_value())
    wait_event(phone, EventType.SECUREJOIN_JOINER_PROGRESS, lambda e: e.progress == 1000)
    expect(page.locator(".status.ok")).to_be_visible()
    expect(page.locator(".chatlist li", has_text=phone.get_config("displayname"))).to_be_visible()
    return own_addr(page)


def own_addr(page: Page):
    """The profile's sending address, from the settings."""
    page.get_by_role("button", name="Settings").first.click()
    settings = page.locator(".settings")
    addr = settings.locator(".profile-info small", has_text="Address:").inner_text().removeprefix("Address: ")
    close_view(settings)
    return addr


def new_chat(page: Page, entry):
    """Opens "New chat" and picks `entry`, e.g. "Add contact", "New group" or a contact's name."""
    page.get_by_role("button", name="New chat").click()
    page.locator(".new-chat .chatlist li", has_text=entry).get_by_role("button").first.click()


def open_profile(page: Page):
    """Opens the profile of the open single chat's contact."""
    page.locator(".chathead").get_by_role("button", name="Edit chat").click()
    profile = page.locator(".settings.contact")
    expect(profile).to_be_visible()
    return profile


def open_chat_info(page: Page):
    """Opens the settings of the open group or Saved messages."""
    page.locator(".chathead").get_by_role("button", name="Edit chat").click()
    info = page.locator(".settings.chat-info")
    expect(info).to_be_visible()
    return info


def close_view(view):
    """Leaves a view like the profile or the chat settings, by its back or close button."""
    view.locator(".chathead :is(.back, .close):visible").click()


def set_nickname(page: Page, name):
    """Sets the open chat contact's nickname and goes back to the chat."""
    profile = open_profile(page)
    profile.get_by_role("textbox", name="Name").fill(name)
    profile.locator(".chathead :is(.back, .close):visible").click()


def open_chat(page: Page, title):
    page.locator(".chatlist li", has_text=title).first.click()


def expect_read(page: Page, title):
    """Messages count as read once they stayed in view for a while; waits for that."""
    expect(page.locator(".chatlist li", has_text=title).first.locator(".badge")).to_have_count(0)


def own_state(page: Page, text):
    """The state mark of the own message with `text`; its data-state is pending, sent, read or failed."""
    return page.locator(".msg.out", has_text=text).locator(".meta .state")


def web_send(page: Page, text):
    page.locator(".composer textarea").fill(text)
    page.locator(".composer textarea").press("Enter")
    expect(own_state(page, text)).to_have_attribute("data-state", re.compile("sent|read"))


def message_action(page: Page, msg, name):
    """Runs `name` from the menu of the message `msg`."""
    msg.hover()
    msg.get_by_role("button", name="More").click()
    page.locator(".menu").get_by_role("menuitem", name=name).click()


def capture_clipboard(page: Page):
    """Replaces the clipboard with `window.copied`, so tests need no clipboard permission."""
    page.evaluate("navigator.clipboard.writeText = async text => { window.copied = text; }")


def start_local_bridge(port):
    """Starts a bridge like on a user's computer, for this worker's web client, and waits until it answers."""
    # 127.0.0.1 is the iroh relay of e2e/relay, for the transfer.
    env = {**os.environ, "HOST_MAP": f"{RELAY}={RELAY_IP},127.0.0.1=127.0.0.1" if RELAY_IP else ""}
    proc = subprocess.Popen(["node", str(ROOT / "bridge/server.mjs"), "--origin", URL, "--port", str(port)], env=env)
    deadline = time.time() + 20
    while True:
        try:
            urllib.request.urlopen(f"http://127.0.0.1:{port}/healthz", timeout=1)
            return proc
        except OSError:
            if time.time() > deadline or proc.poll() is not None:
                proc.terminate()
                raise RuntimeError("local bridge did not start") from None
            time.sleep(0.2)
