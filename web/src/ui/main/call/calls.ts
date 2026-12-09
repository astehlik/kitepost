import { inject, markRaw, provide, reactive, type InjectionKey } from 'vue';
import { callText } from '../../../dc/call-text';
import { callState, RINGING_MS } from '../../../dc/calls';
import type { Chat } from '../../../dc/types';
import { t, type Key } from '../../../i18n';
import { ring } from '../../lib/ringtone';
import { CallSession, type CallHandlers } from '../../lib/webrtc';
import type { Main } from '../state';

export type CallPhase = 'ringing' | 'calling' | 'connecting' | 'connected' | 'reconnecting' | 'ended';

export interface ActiveCall {
  chatId: string;
  /** Unset while the offer of an outgoing call is prepared. */
  msgId?: string;
  incoming: boolean;
  video: boolean;
  phase: CallPhase;
  /** What the call screen says once the call ended, until it closes. */
  ended?: Key;
  error?: string;
  connectedAt?: number;
  mic: boolean;
  camera: boolean;
  remoteVideo: boolean;
  local?: MediaStream;
  remote?: MediaStream;
  /** Number of remote tracks, so that the video element is given the stream again when one is added. */
  remoteTracks: number;
}

type CallEvent = { kind: 'incoming' | 'accepted' | 'ended'; msgId: string; answer?: string };

const CAMERA: MediaTrackConstraints = { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 720 } };

export function callsSupported(): boolean {
  return 'RTCPeerConnection' in window && !!navigator.mediaDevices?.getUserMedia;
}

/** The one call of the main view: an outgoing, ringing or running call and its screen's state. */
export function createCalls(main: Main) {
  const { client } = main;
  const state = reactive<{ call?: ActiveCall }>({});
  let session: CallSession | undefined;
  let stopRing: (() => void) | undefined;
  let notification: Notification | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const gone = (call: ActiveCall) => state.call !== call || call.phase === 'ended';

  const handlers: CallHandlers = {
    phase(p) {
      const call = state.call;
      if (!call || call.phase === 'ended') return;
      if (p === 'failed') return finish('call.failed', true);
      if (p === 'connected') call.connectedAt ??= Date.now();
      // The caller keeps "Calling…" until the answer arrives.
      if (call.phase === 'calling' && p === 'connecting') return;
      call.phase = p;
    },
    remoteTrack(stream) {
      if (!state.call) return;
      state.call.remote = markRaw(stream);
      state.call.remoteTracks = stream.getTracks().length;
    },
    remoteMuted(_audio, video) {
      if (state.call) state.call.remoteVideo = video;
    },
  };

  function stopRinging() {
    stopRing?.();
    stopRing = undefined;
    notification?.close();
    notification = undefined;
  }

  /** Ends the call on this side; `send` tells the other side and the own devices. */
  function finish(reason: Key | undefined, send: boolean, error?: string) {
    const call = state.call;
    if (!call || call.phase === 'ended') return;
    if (send && call.msgId) void client.endCall(call.msgId).catch(e => console.warn('end call', e));
    clearTimeout(timer);
    stopRinging();
    session?.close();
    session = undefined;
    for (const track of call.local?.getTracks() ?? []) track.stop();
    call.phase = 'ended';
    call.ended = reason;
    call.error = error;
    if (!reason && !error) {
      state.call = undefined;
      return;
    }
    if (!error) timer = setTimeout(() => state.call === call && (state.call = undefined), 2000);
  }

  async function media(video: boolean): Promise<MediaStream> {
    const md = navigator.mediaDevices;
    if (video) {
      const both = await md.getUserMedia({ audio: true, video: CAMERA }).catch(() => undefined);
      if (both) return both;
    }
    return md.getUserMedia({ audio: true }).catch(() => {
      throw new Error(t('call.noMicrophone'));
    });
  }

  function notifyRinging(chat: Chat, msgId: string) {
    if (!document.hidden || !('Notification' in window) || Notification.permission !== 'granted') return;
    const m = client.callById(msgId);
    if (!m) return;
    const hide = client.notifyDetails === 'none';
    notification = new Notification(hide ? 'Postmännche' : client.chatTitle(chat), {
      body: callText(m),
      tag: `call:${msgId}`,
      requireInteraction: true,
    });
    notification.onclick = () => {
      window.focus();
      main.open(chat.id);
      notification?.close();
    };
  }

  function incoming(msgId: string) {
    const m = client.callById(msgId);
    const chat = m && client.chats.get(m.chatId);
    // Like core's default "who can call me": contacts, not contact requests.
    if (!m || !chat || chat.isRequest || callState(m) !== 'alerting') return;
    if (state.call && state.call.phase !== 'ended') return;
    clearTimeout(timer);
    state.call = {
      chatId: chat.id,
      msgId,
      incoming: true,
      video: m.call.video,
      phase: 'ringing',
      mic: true,
      camera: false,
      remoteVideo: false,
      remoteTracks: 0,
    };
    const call = state.call;
    stopRing = ring();
    notifyRinging(chat, msgId);
    timer = setTimeout(
      () => call.phase === 'ringing' && finish(undefined, false),
      RINGING_MS - (Date.now() - m.timestamp),
    );
  }

  const calls = {
    state,

    async start(chatId: string, video: boolean) {
      if (state.call && state.call.phase !== 'ended') return;
      clearTimeout(timer);
      state.call = {
        chatId,
        incoming: false,
        video,
        phase: 'calling',
        mic: true,
        camera: false,
        remoteVideo: false,
        remoteTracks: 0,
      };
      const call = state.call;
      try {
        if (!callsSupported()) throw new Error(t('call.unsupported'));
        const local = await media(video);
        if (gone(call)) return local.getTracks().forEach(tr => tr.stop());
        call.local = markRaw(local);
        call.camera = local.getVideoTracks().length > 0;
        const offered = await CallSession.offer(client.iceServers(), local, handlers);
        if (gone(call)) return offered.session.close();
        session = offered.session;
        const msgId = await client.placeCall(chatId, offered.sdp, video);
        call.msgId = msgId;
        if (gone(call)) return void client.endCall(msgId);
        timer = setTimeout(() => call.phase === 'calling' && finish('call.noAnswer', false), RINGING_MS);
      } catch (e) {
        if (!gone(call)) finish(undefined, true, e instanceof Error ? e.message : String(e));
      }
    },

    async accept(video: boolean) {
      const call = state.call;
      if (!call?.msgId || call.phase !== 'ringing') return;
      const offer = client.callById(call.msgId)?.call.offer;
      if (!offer) return finish(undefined, false);
      stopRinging();
      clearTimeout(timer);
      call.phase = 'connecting';
      try {
        if (!callsSupported()) throw new Error(t('call.unsupported'));
        const local = await media(video);
        if (gone(call)) return local.getTracks().forEach(tr => tr.stop());
        call.local = markRaw(local);
        call.camera = local.getVideoTracks().length > 0;
        const answered = await CallSession.answer(client.iceServers(), local, offer, handlers);
        if (gone(call)) return answered.session.close();
        session = answered.session;
        await client.acceptCall(call.msgId, answered.sdp);
      } catch (e) {
        finish(undefined, true, e instanceof Error ? e.message : String(e));
      }
    },

    hangUp: () => {
      const call = state.call;
      if (!call) return;
      if (call.phase === 'ended') {
        clearTimeout(timer);
        state.call = undefined;
        return;
      }
      finish(call.phase === 'ringing' ? undefined : 'call.ended', true);
    },

    setMicrophone(on: boolean) {
      if (!state.call || !session) return;
      state.call.mic = on;
      session.setMicrophone(on);
    },

    async setCamera(on: boolean) {
      const call = state.call;
      if (!call?.local || !session) return;
      const s = session;
      if (!on) {
        call.local.getVideoTracks().forEach(tr => tr.stop());
        call.camera = false;
        return s.setCamera(undefined);
      }
      const stream = await navigator.mediaDevices.getUserMedia({ video: CAMERA }).catch(() => undefined);
      const [track] = stream?.getVideoTracks() ?? [];
      if (!track || gone(call) || session !== s) {
        track?.stop();
        if (!track && !gone(call)) call.error = t('call.noCamera');
        return;
      }
      call.error = undefined;
      call.camera = true;
      await s.setCamera(track);
    },

    /** Listens to the client's call events until the returned function is called, which also ends a call. */
    listen(): () => void {
      const listeners = new AbortController();
      client.addEventListener(
        'call',
        ev => {
          const d = (ev as CustomEvent<CallEvent>).detail;
          if (d.kind === 'incoming') return incoming(d.msgId);
          const call = state.call;
          if (!call || call.msgId !== d.msgId || call.phase === 'ended') return;
          if (d.kind === 'ended')
            return finish(
              call.phase === 'calling' ? 'call.declined' : call.phase === 'ringing' ? undefined : 'call.ended',
              false,
            );
          // Accepted on another own device.
          if (call.incoming) return call.phase === 'ringing' ? finish(undefined, false) : undefined;
          clearTimeout(timer);
          call.phase = 'connecting';
          if (d.answer) session?.setAnswer(d.answer).catch(() => finish('call.failed', true));
        },
        { signal: listeners.signal },
      );
      return () => {
        listeners.abort();
        finish(undefined, true);
      };
    },
  };
  return calls;
}

export type Calls = ReturnType<typeof createCalls>;

const CALLS: InjectionKey<Calls> = Symbol('calls');
export const provideCalls = (calls: Calls) => provide(CALLS, calls);
export const useCalls = () => inject(CALLS)!;
