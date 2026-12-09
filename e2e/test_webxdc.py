import io
import threading
import time
import zipfile
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from deltachat_rpc_client import DeltaChat, EventType
from playwright.sync_api import expect

from helpers import (
    EVENT_TIMEOUT,
    ROOT,
    import_backup,
    open_chat,
    reload_and_unlock,
    set_passphrase,
    wait_event,
    web_send,
)

POLL = ROOT / "web/webxdc/poll-1.0.2.xdc"


def configure_poll(msg, question, answers):
    msg.send_webxdc_status_update(
        {
            "payload": {"action": "configure", "question": question, "answers": answers},
            "info": f'Poll "{question}" created!',
            "summary": question,
        },
        "",
    )


def vote(msg, sender, answer):
    msg.send_webxdc_status_update(
        {"payload": {"action": "vote", "sender": sender, "vote": [answer]}, "info": f"{sender} voted"}, ""
    )


def wait_updates(msg, count):
    deadline = time.monotonic() + EVENT_TIMEOUT
    while True:
        updates = msg.get_webxdc_status_updates()
        if len(updates) >= count:
            return updates
        assert time.monotonic() < deadline, f"only {updates}"
        time.sleep(0.2)


def open_app(page, card_text):
    page.locator(".msg .webxdc", has_text=card_text).click()
    return page.frame_locator(".webxdc-app iframe")


def received_instance(dora):
    ev = wait_event(dora.acc, EventType.INCOMING_MSG)
    return dora.acc.get_message_by_id(ev.msg_id)


def test_vote_in_poll_from_delta_chat(web, dora):
    page = web.page
    violations = []
    page.on("console", lambda m: "Content-Security-Policy" in m.text and violations.append(m.text))
    poll = dora.chat.send_message(file=str(POLL))
    configure_poll(poll, "When do we meet?", ["Monday", "Friday"])

    expect(page.locator(".info", has_text='Poll "When do we meet?" created!')).to_be_visible()
    app = open_app(page, "When do we meet?")
    expect(app.locator("#voteQuestion")).to_have_text("When do we meet?")
    app.get_by_text("Friday").click()
    app.get_by_role("link", name="Vote").click()
    expect(app.locator("#resultsTotalVotes")).to_have_text("1")

    updates = wait_updates(poll, 2)
    assert updates[1]["payload"]["vote"] == [1]
    assert updates[1]["info"] == "Webby voted in 'When do we meet?'"
    postmaennche_voter = updates[1]["payload"]["sender"]

    vote(poll, "dora", 0)
    expect(app.locator("#resultsTotalVotes")).to_have_text("2")
    expect(app.locator("#resultsDiv")).to_contain_text("Monday - 1 vote (50%)")
    expect(page.locator(".info", has_text="dora voted")).to_be_attached()
    assert violations == []

    # The address is per instance and stays the same when the app opens again.
    page.get_by_role("button", name="Close").click()
    app = open_app(page, "When do we meet?")
    expect(app.locator("#resultsTotalVotes")).to_have_text("2")
    assert app.locator("body").evaluate("() => webxdc.selfAddr") == postmaennche_voter


def test_start_poll_in_postmaennche(web, dora):
    page = web.page
    page.get_by_role("button", name="Attach", exact=True).click()
    page.get_by_role("menuitem", name="Poll").click()
    poll = received_instance(dora)
    assert poll.get_snapshot().view_type == "Webxdc"
    assert poll.get_webxdc_info()["name"] == "Poll"
    expect(page.locator(".chatlist li", has_text="Dora").first).to_contain_text("📱 Poll")

    app = open_app(page, "Poll")
    app.locator("#configureQuestion").fill("Lunch?")
    app.locator("#configureAnswer0").fill("Pizza")
    app.locator("#configureAnswer1").fill("Pasta")
    app.get_by_role("link", name="Create Poll").click()
    expect(app.locator("#voteQuestion")).to_have_text("Lunch?")
    expect(page.locator(".msg.out .webxdc")).to_contain_text("Lunch?")

    updates = wait_updates(poll, 1)
    assert updates[0]["payload"]["answers"] == ["Pizza", "Pasta"]
    assert poll.get_webxdc_info()["summary"] == "Lunch?"
    vote(poll, "dora", 1)
    # The poll shows its vote page again with every update.
    expect(page.locator(".info", has_text="dora voted")).to_be_attached()
    app.locator("#votePage").get_by_role("link", name="View Results").click()
    expect(app.locator("#resultsDiv")).to_contain_text("Pasta - 1 vote (100%)")


def test_unknown_app_stays_a_file(web, dora, tmp_path):
    path = tmp_path / "other.xdc"
    data = io.BytesIO()
    with zipfile.ZipFile(data, "w") as z:
        z.writestr("index.html", "<script>alert(1)</script>")
        z.writestr("manifest.toml", 'name = "Other"\n')
    path.write_bytes(data.getvalue())
    dora.chat.send_message(file=str(path))
    msg = web.page.locator(".msg.in", has_text="other.xdc")
    expect(msg.locator(".webxdc-unsupported")).to_have_text(
        "Postmännche runs only selected apps. Open this one in Delta Chat."
    )
    expect(msg.locator("button.webxdc")).to_have_count(0)
    expect(web.page.locator(".chatlist li", has_text="Dora").first).to_contain_text("📱 Other")


LEAK_HITS = []


class Leak(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_GET(self):
        LEAK_HITS.append(self.path)
        self.send_response(204)
        self.end_headers()


def test_app_runs_sandboxed(web, dora):
    """Markup that a peer smuggles into an app neither runs code nor makes requests elsewhere."""
    page = web.page
    server = ThreadingHTTPServer(("127.0.0.1", 0), Leak)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    leak = f"http://127.0.0.1:{server.server_port}"
    LEAK_HITS.clear()
    try:
        poll = dora.chat.send_message(file=str(POLL))
        configure_poll(poll, "Safe?", ["Yes", "No"])
        with page.expect_response(lambda r: "/webxdc/" in r.url and "/index.html" in r.url) as info:
            app = open_app(page, "Safe?")
            expect(app.locator("#voteQuestion")).to_have_text("Safe?")
        csp = info.value.header_value("content-security-policy")
        assert "sandbox allow-scripts" in csp and "'unsafe-inline'" not in csp.split("style-src")[0]

        frame = page.frame_locator(".webxdc-app iframe").locator("body")
        assert frame.evaluate("() => origin") == "null"
        assert frame.evaluate(
            "() => { try { indexedDB.open('postmaennche'); return 'opened' } catch (e) { return e.name } }"
        ) == ("SecurityError")
        frame.evaluate(
            f"""() => document.body.insertAdjacentHTML('beforeend',
                '<img src="x" onerror="window.pwned = 1"><img src="{leak}/img">'
                + '<link rel="stylesheet" href="{leak}/css"><a id="leak" href="{leak}/link">leak</a>')"""
        )
        page.wait_for_timeout(500)
        assert frame.evaluate("() => window.pwned") is None
        page.frame_locator(".webxdc-app iframe").locator("#leak").click()
        frame.evaluate(f"() => {{ location.href = '{leak}/location' }}")
        page.wait_for_timeout(1000)
        assert LEAK_HITS == []
    finally:
        server.shutdown()


def test_updates_reach_the_chat_after_reload(web, dora):
    page = web.page
    poll = dora.chat.send_message(file=str(POLL))
    configure_poll(poll, "Tea or coffee?", ["Tea", "Coffee"])
    vote(poll, "dora", 1)
    expect(page.locator(".info", has_text="dora voted")).to_be_visible()
    web_send(page, "after the poll")
    reload_and_unlock(page)
    open_chat(page, "Dora")
    app = open_app(page, "Tea or coffee?")
    app.get_by_role("link", name="View Results").click()
    expect(app.locator("#resultsDiv")).to_contain_text("Coffee - 1 vote (100%)")


def test_poll_in_exported_backup(web, dora, rpc, tmp_path):
    page = web.page
    poll = dora.chat.send_message(file=str(POLL))
    configure_poll(poll, "Exported?", ["Yes", "No"])
    app = open_app(page, "Exported?")
    app.get_by_text("Yes").click()
    app.get_by_role("link", name="Vote").click()
    wait_updates(poll, 2)
    page.get_by_role("button", name="Close").click()

    page.get_by_role("button", name="Settings").click()
    page.get_by_role("button", name="Export backup").click()
    with page.expect_download() as download:
        page.get_by_role("button", name="Download").click()
    backup = tmp_path / download.value.suggested_filename
    download.value.save_as(backup)

    restored = DeltaChat(rpc).add_account()
    try:
        restored.import_backup(backup)
        chat = next(c for c in restored.get_chatlist() if c.get_basic_snapshot().name == "Dora")
        instance = next(m for m in chat.get_messages() if m.get_snapshot().view_type == "Webxdc")
        assert [u["payload"]["action"] for u in instance.get_webxdc_status_updates()] == ["configure", "vote"]
        assert instance.get_webxdc_info()["summary"].endswith('voted in "Exported?"')
    finally:
        restored.remove()


def test_poll_in_imported_backup(page, make_account, tmp_path):
    phone = make_account("Alice Phone")
    saved = phone.get_contact_by_id(1).create_chat()
    poll = saved.send_message(file=str(POLL))
    configure_poll(poll, "Imported?", ["Yes", "No"])
    vote(poll, "alice", 1)
    wait_updates(poll, 2)
    phone.stop_io()
    phone.export_backup(str(tmp_path), "")
    phone.start_io()

    set_passphrase(page)
    import_backup(page, str(next(tmp_path.glob("*.tar"))))
    open_chat(page, "Saved messages")
    expect(page.locator(".info", has_text="alice voted")).to_be_visible()
    app = open_app(page, "Imported?")
    app.get_by_role("link", name="View Results").click()
    expect(app.locator("#resultsDiv")).to_contain_text("No - 1 vote (100%)")
