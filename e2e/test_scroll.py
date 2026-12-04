"""Where a chat opens and the button that jumps to the newest message."""

from playwright.sync_api import expect

from helpers import open_chat, solid_png, web_send

AT_BOTTOM = "() => { const l = document.querySelector('.messages'); return l.scrollHeight - l.scrollTop - l.clientHeight < 2; }"
IMAGES_LOADED = "() => [...document.querySelectorAll('.messages img')].every(i => i.complete && i.naturalWidth)"


def long_texts(chat, n, prefix):
    for i in range(n):
        chat.send_text(f"{prefix} {i}\n" + "line\n" * 6)


def test_chat_with_images_opens_at_the_last_message(web, dora, tmp_path):
    page = web.page
    (tmp_path / "pic.png").write_bytes(solid_png(400, 300))
    for _ in range(5):
        dora.chat.send_file(str(tmp_path / "pic.png"))
    dora.chat.send_text("after the pictures")
    expect(page.locator(".msg.in", has_text="after the pictures")).to_be_visible()

    open_chat(page, "Phone")
    open_chat(page, "Dora")
    page.wait_for_function(IMAGES_LOADED)
    page.wait_for_timeout(300)
    assert page.evaluate(AT_BOTTOM)
    expect(page.get_by_role("button", name="Jump to the newest message")).to_be_hidden()


def test_chat_opens_at_the_first_unread_message(web, dora):
    page = web.page
    long_texts(dora.chat, 3, "read")
    expect(page.locator(".msg.in", has_text="read 2")).to_be_visible()
    open_chat(page, "Phone")
    long_texts(dora.chat, 8, "unread")
    expect(page.locator(".chatlist li", has_text="Dora").locator(".badge")).to_have_text("8")

    open_chat(page, "Dora")
    divider = page.locator(".messages .unread-divider")
    expect(divider).to_have_text("8 unread messages")
    expect(divider).to_be_in_viewport()
    first = page.locator(".msg.in", has_text="unread 0")
    assert divider.evaluate("(d, m) => d.nextElementSibling === m", first.element_handle())
    expect(page.locator(".msg.in", has_text="unread 7")).not_to_be_in_viewport()

    jump = page.get_by_role("button", name="Jump to the newest message")
    expect(jump).to_be_visible()
    jump.click()
    page.wait_for_function(AT_BOTTOM)
    expect(jump).to_be_hidden()
    expect(divider).to_be_attached()

    open_chat(page, "Phone")
    open_chat(page, "Dora")
    expect(divider).to_have_count(0)
    page.wait_for_function(AT_BOTTOM)


def test_jump_button_counts_messages_that_arrive_above_the_end(web, dora):
    page = web.page
    long_texts(dora.chat, 8, "filler")
    expect(page.locator(".msg.in", has_text="filler 7")).to_be_visible()
    messages = page.locator(".messages")
    messages.evaluate("el => el.scrollTop = 0")
    jump = page.get_by_role("button", name="Jump to the newest message")
    expect(jump).to_be_visible()
    expect(jump.locator(".count")).to_be_hidden()

    dora.chat.send_text("new 1")
    dora.chat.send_text("new 2")
    expect(page.locator(".msg.in", has_text="new 2")).to_be_attached()
    expect(jump.locator(".count")).to_have_text("2")
    assert messages.evaluate("el => el.scrollTop") == 0

    jump.click()
    page.wait_for_function(AT_BOTTOM)
    expect(jump).to_be_hidden()
    dora.chat.send_text("new 3")
    expect(page.locator(".msg.in", has_text="new 3")).to_be_in_viewport()
    page.wait_for_function(AT_BOTTOM)
    web_send(page, "own reply")
    expect(jump).to_be_hidden()
