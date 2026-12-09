"""Voice messages and audio files between the web client and Delta Chat core."""

import io
import math
import struct
import wave

from deltachat_rpc_client import EventType
from deltachat_rpc_client.const import ViewType
from playwright.sync_api import expect

from helpers import open_chat, reload_and_unlock, wait_event


def tone(seconds=2.0, rate=8000):
    out = io.BytesIO()
    with wave.open(out, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(rate)
        w.writeframes(
            b"".join(
                struct.pack("<h", int(8000 * math.sin(i * 440 * 2 * math.pi / rate)))
                for i in range(int(seconds * rate))
            )
        )
    return out.getvalue()


def send_voice(dora, tmp_path, count):
    (tmp_path / "voice.wav").write_bytes(tone())
    for _ in range(count):
        dora.chat.send_message(file=str(tmp_path / "voice.wav"), viewtype=ViewType.VOICE)


def test_voice_messages_from_core_play_one_at_a_time(web, dora, tmp_path):
    page = web.page
    send_voice(dora, tmp_path, 2)
    players = page.locator(".msg .audio-player")
    expect(players).to_have_count(2)
    first, second = players.first, players.nth(1)
    expect(first.locator(".time")).to_have_text("0:02")
    expect(page.locator(".msg .attachment a.file")).to_have_count(0)
    expect(page.locator(".chatlist li", has_text="Dora")).to_contain_text("🎤 Voice message")

    first.get_by_role("button", name="Play: Voice message").click()
    expect(first.get_by_role("button", name="Pause: Voice message")).to_be_visible()
    second.get_by_role("button", name="Play: Voice message").click()
    expect(second.get_by_role("button", name="Pause: Voice message")).to_be_visible()
    expect(first.get_by_role("button", name="Play: Voice message")).to_be_visible()


def test_playback_speed_applies_to_all_players_and_is_kept(web, dora, tmp_path):
    page = web.page
    send_voice(dora, tmp_path, 2)
    players = page.locator(".msg .audio-player")
    expect(players).to_have_count(2)
    players.first.get_by_role("button", name="Playback speed: 1×").click()
    expect(players.get_by_role("button", name="Playback speed: 1.5×")).to_have_count(2)
    second = players.nth(1)
    second.get_by_role("button", name="Play: Voice message").click()
    expect(second.get_by_role("button", name="Pause: Voice message")).to_be_visible()
    assert second.locator("audio").evaluate("a => a.playbackRate") == 1.5

    reload_and_unlock(page)
    open_chat(page, "Dora")
    expect(page.get_by_role("button", name="Playback speed: 1.5×").first).to_be_visible()


def test_audio_file_from_core_plays_inline(web, dora, tmp_path):
    page = web.page
    (tmp_path / "song.wav").write_bytes(tone(3))
    dora.chat.send_file(str(tmp_path / "song.wav"))
    player = page.locator(".msg .audio-player")
    expect(player.get_by_role("button", name="Play: song.wav")).to_be_enabled()
    expect(player.locator(".time")).to_have_text("0:03")
    expect(page.locator(".msg .attachment a.file")).to_have_text("📎 song.wav")


def test_recorded_voice_message_arrives_as_voice(web, dora):
    page = web.page
    page.get_by_role("button", name="Record voice message").click()
    expect(page.locator(".composer .recording")).to_contain_text("Recording 0:01")
    page.locator(".composer").get_by_role("button", name="Send").click()
    expect(page.locator(".composer .recording")).to_have_count(0)
    expect(page.locator(".msg.out .audio-player")).to_be_visible()
    expect(page.locator(".msg.out .meta .state")).to_have_attribute("data-state", "sent")

    ev = wait_event(dora.acc, EventType.INCOMING_MSG)
    snap = dora.acc.get_message_by_id(ev.msg_id).get_snapshot()
    assert snap.view_type == ViewType.VOICE
    assert snap.duration >= 1000


def test_recording_can_be_discarded(web, dora):
    page = web.page
    page.get_by_role("button", name="Record voice message").click()
    expect(page.locator(".composer .recording")).to_be_visible()
    page.get_by_role("button", name="Discard recording").click()
    expect(page.locator(".composer .recording")).to_have_count(0)
    expect(page.locator(".composer textarea")).to_be_visible()
    expect(page.locator(".msg.out")).to_have_count(0)
