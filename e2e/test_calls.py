"""Calls with Delta Chat core: core carries the SDP like for its apps, a peer connection in the page answers it."""

import re
import time

import pytest
from deltachat_rpc_client import DeltaChat, EventType
from playwright.sync_api import expect

from helpers import RELAY_IP, transport, turn_server, wait_event

PEER_SETUP = """
async (pc, video) => {
  const muted = pc.createDataChannel('mutedState', { negotiated: true, id: 3 });
  muted.onopen = () => muted.send(JSON.stringify({ audioEnabled: true, videoEnabled: video }));
  const media = await navigator.mediaDevices.getUserMedia({ audio: true, video });
  for (const t of media.getTracks()) pc.addTrack(t, media);
  // Like Delta Chat Android, which keeps the video line sending without a camera.
  const tx = pc.getTransceivers().find(t => t.receiver.track.kind === 'video');
  if (tx) tx.direction = 'sendrecv';
  else pc.addTransceiver('video', { direction: 'sendrecv' });
}
"""

GATHERED = """
pc => new Promise(resolve => {
  const done = () => pc.iceGatheringState === 'complete' && resolve(pc.localDescription.sdp);
  pc.addEventListener('icegatheringstatechange', done);
  done();
})
"""

OFFER = f"""
async video => {{
  const pc = (window.testPeer = new RTCPeerConnection());
  await ({PEER_SETUP})(pc, video);
  await pc.setLocalDescription(await pc.createOffer());
  return ({GATHERED})(pc);
}}
"""

ANSWER = f"""
async ([offer, config]) => {{
  const pc = (window.testPeer = new RTCPeerConnection(config));
  await pc.setRemoteDescription({{ type: 'offer', sdp: offer }});
  await ({PEER_SETUP})(pc, false);
  await pc.setLocalDescription(await pc.createAnswer());
  return ({GATHERED})(pc);
}}
"""

RECEIVED = """
async kind => {
  let bytes = 0;
  (await window.testPeer.getStats()).forEach(s => {
    if (s.type === 'inbound-rtp' && s.kind === kind) bytes += s.bytesReceived;
  });
  return bytes;
}
"""

PLAYING = """
() => {
  const a = document.querySelector('.call-screen audio');
  return !!a && !a.paused && a.readyState >= 2 && a.currentTime > 0.5;
}
"""

SELECTED_CANDIDATE = """
async () => {
  const stats = await window.testPeer.getStats();
  let type;
  stats.forEach(s => {
    if (s.type === 'candidate-pair' && s.state === 'succeeded' && (s.nominated || s.selected))
      type = stats.get(s.localCandidateId)?.candidateType;
  });
  return type;
}
"""

DURATION = re.compile(r"^\d\d:\d\d$")


def poll(page, fn, arg=None, timeout=30):
    deadline = time.monotonic() + timeout
    while not (value := page.evaluate(fn, arg)):
        assert time.monotonic() < deadline, f"{fn} stayed {value!r}"
        page.wait_for_timeout(250)
    return value


def test_video_call_from_delta_chat(dora, web):
    page = web.page
    offer = page.evaluate(OFFER, True)
    call = dora.chat.place_outgoing_call(offer, True)

    screen = page.locator(".call-screen")
    expect(screen.locator(".peer")).to_contain_text("Dora")
    expect(screen.locator(".call-status")).to_have_text("Incoming video call")
    screen.get_by_role("button", name="Accept with video").click()

    accepted = wait_event(dora.acc, EventType.OUTGOING_CALL_ACCEPTED, lambda e: e.msg_id == call.id)
    assert accepted.accept_call_info.startswith("v=0")
    page.evaluate(
        "answer => window.testPeer.setRemoteDescription({ type: 'answer', sdp: answer })", accepted.accept_call_info
    )

    expect(screen.locator(".call-status")).to_have_text(DURATION)
    expect(screen).to_have_class(re.compile(r"\bremote-video\b"))
    poll(page, "() => document.querySelector('.call-screen video.remote').videoWidth")
    poll(page, RECEIVED, "audio")
    poll(page, RECEIVED, "video")
    poll(page, PLAYING)

    screen.get_by_role("button", name="Hang up").click()
    wait_event(dora.acc, EventType.CALL_ENDED, lambda e: e.msg_id == call.id)
    expect(screen).to_be_hidden()
    expect(page.locator(".msg .call-entry").last).to_have_text("Incoming video call, less than a minute")


def test_call_to_delta_chat(dora, web):
    page = web.page
    page.locator(".chathead").get_by_role("button", name="Call", exact=True).click()

    incoming = wait_event(dora.acc, EventType.INCOMING_CALL)
    assert not incoming.has_video
    screen = page.locator(".call-screen")
    expect(screen.locator(".call-status")).to_have_text("Calling…")
    answer = page.evaluate(ANSWER, [incoming.place_call_info, {}])
    dora.acc.get_message_by_id(incoming.msg_id).accept_incoming_call(answer)

    expect(screen.locator(".call-status")).to_have_text(DURATION)
    poll(page, RECEIVED, "audio")
    poll(page, PLAYING)
    screen.get_by_role("button", name="Mute").click()
    expect(screen.get_by_role("button", name="Unmute")).to_be_visible()

    dora.acc.get_message_by_id(incoming.msg_id).end_call()
    expect(screen.locator(".call-status")).to_have_text("Call ended")
    expect(screen).to_be_hidden()
    expect(page.locator(".msg .call-entry").last).to_have_text("Outgoing call, less than a minute")


@pytest.mark.local_relay
def test_call_through_the_relays_turn_server(dora, web):
    page = web.page
    page.locator(".chathead").get_by_role("button", name="Call", exact=True).click()
    incoming = wait_event(dora.acc, EventType.INCOMING_CALL)
    assert " typ relay " in incoming.place_call_info, incoming.place_call_info

    relay_only = {"iceServers": [turn_server(dora.acc)], "iceTransportPolicy": "relay"}
    answer = page.evaluate(ANSWER, [incoming.place_call_info, relay_only])
    assert " typ relay " in answer and " typ host " not in answer, answer
    dora.acc.get_message_by_id(incoming.msg_id).accept_incoming_call(answer)

    screen = page.locator(".call-screen")
    expect(screen.locator(".call-status")).to_have_text(DURATION)
    poll(page, RECEIVED, "audio")
    assert poll(page, SELECTED_CANDIDATE) == "relay"
    screen.get_by_role("button", name="Hang up").click()
    wait_event(dora.acc, EventType.CALL_ENDED, lambda e: e.msg_id == incoming.msg_id)


def test_declined_and_missed_calls(dora, web):
    page = web.page
    screen = page.locator(".call-screen")
    call = dora.chat.place_outgoing_call(page.evaluate(OFFER, False), False)
    expect(screen.locator(".call-status")).to_have_text("Incoming call")
    screen.get_by_role("button", name="Decline").click()
    wait_event(dora.acc, EventType.CALL_ENDED, lambda e: e.msg_id == call.id)
    expect(screen).to_be_hidden()
    expect(page.locator(".msg .call-entry").last).to_have_text("Declined call")

    call = dora.chat.place_outgoing_call(page.evaluate(OFFER, False), False)
    expect(screen.locator(".call-status")).to_have_text("Incoming call")
    call.end_call()
    expect(screen).to_be_hidden()
    expect(page.locator(".msg .call-entry").last).to_have_text("Missed call")
    expect(page.locator(".chatlist li", has_text="Dora").first).to_contain_text("Missed call")


def test_calls_in_backups_restore_in_core(dora, web, rpc, tmp_path):
    page = web.page
    page.locator(".chathead").get_by_role("button", name="Video call").click()
    incoming = wait_event(dora.acc, EventType.INCOMING_CALL)
    expect(page.locator(".call-screen .call-status")).to_have_text("Calling…")
    page.locator(".call-screen").get_by_role("button", name="Hang up").click()
    wait_event(dora.acc, EventType.CALL_ENDED, lambda e: e.msg_id == incoming.msg_id)
    expect(page.locator(".msg .call-entry").last).to_have_text("Canceled call")

    page.get_by_role("button", name="Settings").click()
    page.get_by_role("button", name="Export backup").click()
    with page.expect_download() as download:
        page.get_by_role("button", name="Download").click()
    backup = tmp_path / download.value.suggested_filename
    download.value.save_as(backup)

    restored = DeltaChat(rpc).add_account()
    try:
        restored.import_backup(backup)
        if RELAY_IP:
            login = restored.list_transports()[0]
            restored.add_or_update_transport(transport(web.addr, login["password"]))
        chat = next(c for c in restored.get_chatlist() if c.get_basic_snapshot().name == "Dora")
        calls = [m for m in chat.get_messages() if m.get_snapshot().view_type == "Call"]
        assert len(calls) == 1
        info = calls[0].get_call_info()
        assert info.has_video and info.state.kind == "Canceled", info
    finally:
        restored.remove()
