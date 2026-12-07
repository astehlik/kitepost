"""The invite service against the local relay."""

import hashlib
import re
import secrets

import pytest
from deltachat_rpc_client import DeltaChat
from playwright.sync_api import expect

from helpers import (
    ADMIN_TOKEN,
    INVITE,
    INVITE_APP_URL,
    IPHONE,
    RELAY,
    URL,
    own_addr,
    relay_exec,
    set_passphrase,
    skip_phone,
    submit_new_profile,
    transport,
)

pytestmark = pytest.mark.local_relay


@pytest.fixture
def registration_closed():
    relay_exec("touch", "/etc/chatmail-nocreate")
    yield
    relay_exec("rm", "-f", "/etc/chatmail-nocreate")


@pytest.fixture
def admin(context):
    page = context.new_page()
    page.goto(INVITE + "admin")
    page.locator('input[type="password"]').fill(ADMIN_TOKEN)
    page.get_by_role("button", name="Sign in").click()
    expect(page.get_by_role("button", name="Create invite link")).to_be_visible()
    return page


def create_invite(admin, note="", uses=1):
    previous = admin.locator("#link").inner_text() if admin.locator("#link").count() else None
    admin.locator('input[name="note"]').fill(note)
    admin.locator('input[name="uses"]').fill(str(uses))
    admin.get_by_role("button", name="Create invite link").click()
    if previous:
        expect(admin.locator("#link")).not_to_have_text(previous)
    link = admin.locator("#link").inner_text()
    assert link.startswith(INVITE) and len(link) == len(INVITE) + 24, link
    return link


def redeem(page, link):
    """Creates the account and returns its address and dclogin link."""
    page.goto(link)
    page.get_by_role("button", name="Create my address").click()
    expect(page.locator("h1")).to_have_text("Your address is ready")
    assert page.url.startswith(INVITE + "s/") and "#" in page.url, page.url
    addr = page.locator("strong").first.inner_text()
    return addr, page.locator('a[href^="dclogin:"]').get_attribute("href")


def web_link(page):
    """The link of "Open in the browser", which sits in a step of the result page."""
    return page.locator("a[data-web]").get_attribute("href")


@pytest.mark.exclusive
def test_open_registration_is_closed(page, registration_closed):
    set_passphrase(page)
    submit_new_profile(page)
    expect(page.locator("form .error")).to_contain_text("failed")


def test_admin_needs_the_token(context):
    page = context.new_page()
    page.goto(INVITE + "admin")
    page.locator('input[type="password"]').fill("wrong-token-wrong-token-wrong")
    page.get_by_role("button", name="Sign in").click()
    expect(page.locator(".error")).to_have_text("Wrong admin token")


def test_admin_offers_a_message_with_both_steps(admin):
    link = create_invite(admin)
    message = admin.get_by_label("Message for the invited person")
    expect(message).to_have_value(re.compile(r"^I'm inviting you to Delta Chat, a free and secure chat app\."))
    expect(message).to_have_value(re.compile(r"1\. Install Delta Chat: https://get\.delta\.chat\n"))
    expect(message).to_have_value(
        re.compile(re.escape(f"tap “Create my address” and then “Open in Delta Chat”:\n{link}?lang=en\n"))
    )
    assert RELAY not in message.input_value()
    expect(message).to_have_value(re.compile(r"\n\nThe link works only once, so please don't pass it on\.$"))
    admin.get_by_label("Language of the message").select_option("de")
    expect(message).to_have_value(
        re.compile(
            re.escape(f"tippe auf „Meine Adresse erstellen“ und danach auf „In Delta Chat öffnen“:\n{link}?lang=de\n")
        )
    )


def test_static_files_change_their_url_with_their_content(context):
    page = context.new_page()
    page.goto(INVITE + "admin")
    urls = [page.locator("link[rel=stylesheet]").get_attribute("href")]
    urls += [src for src in page.locator("script").evaluate_all("els => els.map(e => e.getAttribute('src'))")]
    assert len(urls) == 3, urls
    for url in urls:
        _, version = url.split("?v=")
        body = page.request.get(INVITE + url).body()
        assert version == hashlib.sha256(body).hexdigest()[:12], url


def test_sign_out_sits_beside_the_language_select(admin):
    tools = admin.locator(".card-tools")
    tools.get_by_role("button", name="Sign out").click()
    expect(admin.locator('input[type="password"]')).to_be_visible()
    expect(tools.get_by_role("button", name="Sign out")).to_have_count(0)
    expect(tools.get_by_label("Language")).to_be_visible()


def test_copy_gives_feedback(admin):
    create_invite(admin)
    button = admin.locator(".linkrow button")
    expect(button).to_have_text("Copy link")
    button.click()
    expect(button).to_have_text(re.compile("Copied|copy it with Ctrl"))
    expect(button).to_have_text("Copy link", timeout=5000)


def test_invite_works_once(admin, context):
    link = create_invite(admin, "For Frieda")
    friend = context.new_page()
    friend.goto(link)
    friend.goto(link)
    expect(friend.locator("h1")).to_contain_text("invited")
    expect(friend.locator(".note")).to_have_text("For Frieda")

    addr, dclogin = redeem(friend, link)
    assert addr.endswith("@" + RELAY) and dclogin.startswith(f"dclogin:{addr}?p=") and "ic=3" in dclogin

    again = context.new_page()
    assert again.goto(link).status == 410
    expect(again.locator("h1")).to_contain_text("no longer valid")
    assert again.request.post(link).status == 410
    admin.reload()
    expect(admin.locator("tbody tr", has_text=addr)).to_contain_text("used")


def test_result_page_leads_through_the_ways(admin, context):
    friend = context.new_page()
    _, dclogin = redeem(friend, create_invite(admin))
    expect(friend.get_by_role("heading", name="How do you want to chat?")).to_be_visible()
    expect(friend.locator(".way-option strong")).to_have_text(
        ["Use Delta Chat in the browser", "Only use Delta Chat on the phone", "Save for later"]
    )

    friend.get_by_role("button", name="Only use Delta Chat on the phone").click()
    expect(friend.get_by_role("heading", name="Step 1 of 2: Install Delta Chat on your phone")).to_be_visible()
    expect(friend.get_by_role("link", name="Download page")).to_have_attribute("href", "https://get.delta.chat")
    friend.get_by_role("button", name="Installed").click()
    step = friend.locator('[data-step="app"]')
    expect(step.get_by_role("heading")).to_have_text("Step 2 of 2: Log in on your phone")
    expect(step.locator("img.qr")).to_be_visible()
    expect(step.get_by_role("link", name="Open in Delta Chat")).to_have_attribute("href", dclogin)
    expect(step.get_by_role("link", name="Open in Delta Chat")).to_have_class(re.compile(r"\bprimary\b"))
    expect(step.locator(".warn")).to_contain_text("For your first device only")
    expect(step).to_contain_text("I already use Delta Chat")

    friend.reload()
    expect(step.get_by_role("heading")).to_be_visible()
    friend.get_by_role("button", name="Back").click()
    expect(friend.get_by_role("heading", name="Step 1 of 2: Install Delta Chat on your phone")).to_be_visible()
    friend.go_back()
    friend.get_by_role("button", name="Use Delta Chat in the browser").click()
    expect(friend.get_by_role("link", name="Open in the browser")).to_be_visible()
    friend.get_by_role("button", name="Back").click()
    friend.get_by_role("button", name="Save for later").click()
    expect(friend.locator(".save input")).to_have_value(friend.url)
    expect(friend.get_by_role("button", name="Print")).to_be_visible()


def test_web_client_logs_in_from_invite(admin, context):
    friend = context.new_page()
    addr, _ = redeem(friend, create_invite(admin))
    href = web_link(friend)
    assert href.startswith(INVITE_APP_URL + "#login=dclogin"), href
    href = URL + href.removeprefix(INVITE_APP_URL)

    web = context.new_page()
    web.route("**/config.json", lambda route: route.fulfill(json={"handoffUrl": INVITE}))
    set_passphrase(web, href)
    expect(web.locator(".field", has_text="E-mail address").locator("input")).to_have_value(addr)
    expect(web.locator(".field", has_text="Chatmail relay")).to_be_hidden()
    expect(web.get_by_role("button", name="Back", exact=True)).to_have_count(0)
    web.get_by_role("button", name="Log in").click()
    expect(web.get_by_role("heading", name="Use it on your phone too")).to_be_visible()
    web.get_by_role("button", name="Installed, not set up yet").click()
    expect(web.locator(".phone-setup svg")).to_be_visible()
    web.get_by_role("button", name="Back", exact=True).click()
    skip_phone(web)
    expect(web.locator(".status.ok")).to_be_visible()
    assert own_addr(web) == addr


def test_core_logs_in_from_invite(admin, context, rpc):
    addr, dclogin = redeem(context.new_page(), create_invite(admin))
    password = dclogin.split("?p=", 1)[1].split("&", 1)[0]
    acc = DeltaChat(rpc).add_account()
    try:
        acc.add_or_update_transport(transport(addr, password))
        acc.start_io()
        assert acc.list_transports()[0]["addr"] == addr
    finally:
        acc.stop_io()
        acc.remove()


def test_create_button_is_disabled_while_submitting(admin, context):
    friend = context.new_page()
    friend.goto(create_invite(admin))
    # Keeps the page, so the state during the submission can be inspected.
    friend.evaluate("document.querySelector('form[method=post]').addEventListener('submit', e => e.preventDefault())")
    button = friend.get_by_role("button", name="Create my address")
    button.click()
    expect(button).to_be_disabled()
    expect(button).to_have_attribute("aria-busy", "true")


def test_revoked_invite_stops_working(admin, context):
    # Other xdist workers add invites to the same table.
    note = f"revoke {secrets.token_hex(4)}"
    link = create_invite(admin, note)
    row = admin.locator("tbody tr", has_text=note)
    release = []
    admin.route("**/api/invites/*", lambda route: release.append(route))
    revoke = row.get_by_role("button", name="Revoke")
    revoke.click()
    expect(revoke).to_be_disabled()
    expect(revoke).to_have_attribute("aria-busy", "true")
    release[0].continue_()
    admin.unroute("**/api/invites/*")
    expect(row).to_contain_text("revoked")
    assert context.new_page().goto(link).status == 410


def test_deleted_account_is_gone_from_the_relay(admin, context):
    addr, _ = redeem(context.new_page(), create_invite(admin))
    mailbox = f"/home/vmail/mail/{RELAY}/{addr}"
    relay_exec("test", "-f", f"{mailbox}/password")
    admin.reload()
    row = admin.locator(".account", has_text=addr)

    admin.once("dialog", lambda dialog: dialog.dismiss())
    row.get_by_role("button", name="Delete").click()
    relay_exec("test", "-f", f"{mailbox}/password")

    admin.once("dialog", lambda dialog: dialog.accept())
    row.get_by_role("button", name="Delete").click()
    expect(row.locator("del")).to_have_text(addr)
    expect(row.get_by_role("button")).to_have_count(0)
    relay_exec("test", "!", "-e", mailbox)


def test_second_key_on_the_same_address_is_reported(admin, context, rpc):
    friend = context.new_page()
    addr, dclogin = redeem(friend, create_invite(admin))
    href = web_link(friend)
    web = context.new_page()
    set_passphrase(web, URL + href.removeprefix(INVITE_APP_URL))
    web.get_by_role("button", name="Log in").click()
    skip_phone(web)
    expect(web.locator(".status.ok")).to_be_visible()
    warning = web.locator(".key-warning")
    expect(warning).to_be_hidden()

    password = dclogin.split("?p=", 1)[1].split("&", 1)[0]
    other = DeltaChat(rpc).add_account()
    try:
        other.add_or_update_transport(transport(addr, password))
        other.set_config("bcc_self", "1")
        other.start_io()
        other.get_contact_by_id(1).create_chat().send_text("from a second key")
        expect(warning).to_contain_text("its own key")
        warning.get_by_role("button", name="Hide").click()
        expect(warning).to_be_hidden()
    finally:
        other.stop_io()
        other.remove()


def test_setup_link_works_until_the_first_login(admin, context, rpc):
    friend = context.new_page()
    addr, dclogin = redeem(friend, create_invite(admin))
    web = web_link(friend)
    link = friend.url
    expect(friend.locator(".save input")).to_have_value(link)
    friend.reload()
    expect(friend.locator("a[data-app]")).to_have_attribute("href", dclogin)

    later = context.new_page()
    later.goto(link)
    expect(later.locator("a[data-app]")).to_have_attribute("href", dclogin)
    expect(later.locator("a[data-web]")).to_have_attribute("href", web)

    password = dclogin.split("?p=", 1)[1].split("&", 1)[0]
    acc = DeltaChat(rpc).add_account()
    try:
        acc.add_or_update_transport(transport(addr, password))
        acc.start_io()
        again = context.new_page()
        again.goto(link)
        expect(again.locator("h1")).to_have_text("This address is already set up")
        expect(again.locator("a[data-app]")).to_have_count(0)
        expect(again.locator("main")).to_contain_text("Set up phone")
    finally:
        acc.stop_io()
        acc.remove()

    assert context.new_page().goto(INVITE + "s/" + "A" * 22).status == 410


def test_phone_opens_delta_chat_with_installing_as_a_hint(admin, browser):
    phone = browser.new_context(user_agent=IPHONE)
    try:
        page = phone.new_page()
        link = create_invite(admin)
        page.goto(link)
        expect(
            page.locator("p.small", has_text="not on this phone yet").get_by_role("link", name="install it")
        ).to_have_attribute("href", "https://get.delta.chat")
        _, dclogin = redeem(page, link)
        expect(page.locator(".way-option strong")).to_have_text(
            ["Use Delta Chat on this phone", "Use Delta Chat in the browser", "Save for later"]
        )
        page.get_by_role("button", name="Use Delta Chat on this phone").click()
        app = page.locator('[data-step="app"]')
        expect(app.get_by_role("heading")).to_have_text("Set up your address in Delta Chat")
        expect(app.get_by_role("link", name="Open in Delta Chat")).to_have_attribute("href", dclogin)
        expect(app.get_by_role("link", name="Open in Delta Chat")).to_have_class(re.compile(r"\bprimary\b"))
        expect(app.locator(".small").get_by_role("link", name="Install it")).to_have_attribute(
            "href", "https://get.delta.chat"
        )
        expect(app.locator("img.qr")).to_have_count(0)

        page.add_init_script("navigator.share = async data => { window.shared = data; }")
        page.reload()
        page.get_by_role("button", name="Back").click()
        page.get_by_role("button", name="Save for later").click()
        save = page.locator('[data-step="save"]')
        expect(save.locator("img.qr")).to_have_count(0)
        expect(save.get_by_role("button", name="Print")).to_have_count(0)
        expect(save.get_by_role("button", name="Copy")).to_be_visible()
        save.get_by_role("button", name="Share").click()
        assert page.evaluate("() => window.shared.url") == page.url
    finally:
        phone.close()


def test_invite_for_several_people_may_be_passed_on(admin, page):
    link = create_invite(admin, uses=5)
    message = admin.get_by_label("Message for the invited person")
    expect(message).to_have_value(re.compile(r"\n\nUp to 5 people can get an address with this link\.$"))
    expect(message).not_to_have_value(re.compile("pass it on"))
    page.goto(link)
    expect(page.locator(".card")).to_contain_text("Nothing is created until you press the button.")
    expect(page.locator(".card")).not_to_contain_text("only once")


def test_result_page_falls_back_to_the_choice_for_a_step_it_lacks(admin, browser):
    """A step remembered on a computer, such as installing, does not exist in the phone layout."""
    phone = browser.new_context(user_agent=IPHONE)
    try:
        page = phone.new_page()
        redeem(page, create_invite(admin))
        page.evaluate("() => history.replaceState({ step: 'install' }, '')")
        page.reload()
        expect(page.get_by_role("heading", name="How do you want to chat?")).to_be_visible()
        page.get_by_role("button", name="Use Delta Chat on this phone").click()
        page.get_by_role("button", name="Back").click()
        expect(page.get_by_role("heading", name="How do you want to chat?")).to_be_visible()
    finally:
        phone.close()


def test_result_page_buttons_fit_in_one_row_on_a_small_phone(admin, browser):
    phone = browser.new_context(user_agent=IPHONE, locale="de-DE", viewport={"width": 360, "height": 740})
    try:
        page = phone.new_page()
        page.goto(create_invite(admin))
        page.get_by_role("button", name="Meine Adresse erstellen").click()
        for way in ("Delta Chat auf diesem Handy nutzen", "Delta Chat im Browser nutzen"):
            page.get_by_role("button", name=way).click()
            step = page.locator("[data-step]:visible .step-actions")
            back, forward = step.get_by_role("button", name="Zurück"), step.locator(".step-forward > *")
            assert back.bounding_box()["y"] == forward.bounding_box()["y"], way
            back.click()
    finally:
        phone.close()


def test_computer_shows_no_install_hint_before_the_invite(admin, context):
    page = context.new_page()
    page.goto(create_invite(admin))
    expect(page.locator("h1")).to_have_text("You're invited to Delta Chat")
    expect(page.locator(".card")).not_to_contain_text(RELAY)
    expect(page.get_by_role("button", name="Create my address")).to_be_visible()
    expect(page.locator('a[href="https://get.delta.chat"]')).to_have_count(0)


def test_install_page_is_gone(context):
    assert context.new_page().goto(INVITE + "install").status == 404


def test_selection_by_state(admin):
    note = f"pick {secrets.token_hex(4)}"
    create_invite(admin, note + " open")
    create_invite(admin, note + " revoked")
    admin.locator("tbody tr", has_text=note + " revoked").get_by_role("button", name="Revoke").click()
    open_box = admin.locator("tbody tr", has_text=note + " open").get_by_role("checkbox")
    revoked_box = admin.locator("tbody tr", has_text=note + " revoked").get_by_role("checkbox")
    choose = admin.get_by_label("Select invites")
    expect(admin.locator("tbody tr", has_text=note + " revoked").locator(".status")).to_have_text("revoked")

    choose.select_option("revoked")
    expect(revoked_box).to_be_checked()
    expect(open_box).not_to_be_checked()
    choose.select_option("open")
    expect(open_box).to_be_checked()
    expect(revoked_box).not_to_be_checked()
    choose.select_option("all")
    expect(revoked_box).to_be_checked()
    choose.select_option("none")
    expect(open_box).not_to_be_checked()
    expect(admin.get_by_role("button", name="Delete selection")).to_be_disabled()

    open_box.check()
    expect(choose).to_have_value("")
    expect(admin.locator(".bulk")).to_contain_text("1 selected")


def test_selected_invites_are_revoked_and_deleted_with_their_accounts(admin, context):
    note = f"bulk {secrets.token_hex(4)}"
    unused = create_invite(admin, note + " unused")
    addr, _ = redeem(context.new_page(), create_invite(admin, note + " used"))
    admin.reload()
    rows = admin.locator("tbody tr", has_text=note)
    expect(rows).to_have_count(2)
    for i in range(2):
        rows.nth(i).get_by_role("checkbox").check()

    messages = []
    admin.once("dialog", lambda dialog: (messages.append(dialog.message), dialog.accept()))
    admin.get_by_role("button", name="Revoke selection").click()
    expect(admin.locator("tbody tr", has_text=note + " unused")).to_contain_text("revoked")
    assert messages == ["Revoke 1 invites? They cannot be used afterwards."], messages
    assert context.new_page().goto(unused).status == 410

    for i in range(2):
        rows.nth(i).get_by_role("checkbox").check()
    admin.once("dialog", lambda dialog: (messages.append(dialog.message), dialog.accept()))
    admin.get_by_role("button", name="Delete selection").click()
    expect(rows).to_have_count(0)
    assert "Delete 2 invites and their 1 accounts" in messages[-1], messages
    relay_exec("test", "!", "-e", f"/home/vmail/mail/{RELAY}/{addr}")
