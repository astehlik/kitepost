"""Where a chat opens."""

from playwright.sync_api import expect

from helpers import open_chat, solid_png

AT_BOTTOM = "() => { const l = document.querySelector('.messages'); return l.scrollHeight - l.scrollTop - l.clientHeight < 2; }"
IMAGES_LOADED = "() => [...document.querySelectorAll('.messages img')].every(i => i.complete && i.naturalWidth)"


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

