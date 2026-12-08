import { defineComponent, onBeforeUnmount, onMounted, ref } from 'vue';
import { t } from '../../../i18n';
import { chatAvatar } from '../../components/Avatar';
import { Icon } from '../../components/Icon';
import { ICONS } from '../../icons';
import { useMain } from '../state';
import { useCalls, type ActiveCall } from './calls';

function duration(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const mm = String(Math.floor(s / 60) % 60).padStart(2, '0');
  const ss = String(s % 60).padStart(2, '0');
  return s >= 3600 ? `${Math.floor(s / 3600)}:${mm}:${ss}` : `${mm}:${ss}`;
}

const sources = new WeakMap<HTMLMediaElement, MediaStream>();

/**
 * Gives a media element the stream's tracks of one kind, again when tracks were added, which not every
 * browser picks up itself. Sound gets its own element: a video element waits for a first frame, and
 * Delta Chat Android sends a video track without frames while its camera is off.
 */
function play(stream: MediaStream | undefined, tracks: number, kind: 'audio' | 'video') {
  return (el: unknown) => {
    if (!(el instanceof HTMLMediaElement)) return;
    if (sources.get(el) === stream && el.dataset.tracks === String(tracks)) return;
    if (stream) sources.set(el, stream);
    else sources.delete(el);
    el.dataset.tracks = String(tracks);
    el.srcObject = stream
      ? new MediaStream(kind === 'audio' ? stream.getAudioTracks() : stream.getVideoTracks())
      : null;
  };
}

function CallButton(p: { d: string; label: string; kind?: 'accept' | 'end' | 'off'; onClick: () => void }) {
  return (
    <button type="button" class={['call-button', p.kind]} aria-label={p.label} title={p.label} onClick={p.onClick}>
      <Icon d={p.d} />
      <span>{p.label}</span>
    </button>
  );
}

/** The screen of the running or ringing call, above the main view. */
export const CallView = defineComponent({
  setup() {
    const main = useMain();
    const calls = useCalls();
    const { client } = main;
    const now = ref(Date.now());
    const tick = setInterval(() => (now.value = Date.now()), 1000);
    onBeforeUnmount(() => clearInterval(tick));
    const screen = ref<HTMLElement>();
    onMounted(() => screen.value?.querySelector<HTMLElement>('.call-controls button')?.focus());

    function status(c: ActiveCall): string {
      if (c.phase === 'ended') return c.error ?? (c.ended ? t(c.ended) : '');
      if (c.phase === 'ringing') return t(c.video ? 'call.incomingVideo' : 'call.incoming');
      if (c.phase === 'calling') return t('call.calling');
      if (c.phase === 'connecting') return t('call.connecting');
      if (c.phase === 'reconnecting') return t('call.reconnecting');
      return duration(now.value - (c.connectedAt ?? now.value));
    }

    function controls(c: ActiveCall) {
      if (c.phase === 'ended') {
        return c.error ? <CallButton d={ICONS.close} label={t('close')} onClick={calls.hangUp} /> : null;
      }
      if (c.phase === 'ringing') {
        return [
          <CallButton d={ICONS.hangUp} label={t('call.decline')} kind="end" onClick={calls.hangUp} />,
          <CallButton
            d={ICONS.phone}
            label={t('call.accept')}
            kind="accept"
            onClick={() => void calls.accept(false)}
          />,
          c.video ? (
            <CallButton
              d={ICONS.video}
              label={t('call.acceptVideo')}
              kind="accept"
              onClick={() => void calls.accept(true)}
            />
          ) : null,
        ];
      }
      return [
        <CallButton
          d={c.mic ? ICONS.mic : ICONS.micOff}
          label={t(c.mic ? 'call.mute' : 'call.unmute')}
          kind={c.mic ? undefined : 'off'}
          onClick={() => calls.setMicrophone(!c.mic)}
        />,
        <CallButton
          d={c.camera ? ICONS.video : ICONS.videoOff}
          label={t(c.camera ? 'call.cameraOff' : 'call.cameraOn')}
          kind={c.camera ? undefined : 'off'}
          onClick={() => void calls.setCamera(!c.camera)}
        />,
        <CallButton d={ICONS.hangUp} label={t('call.hangUp')} kind="end" onClick={calls.hangUp} />,
      ];
    }

    return () => {
      const c = calls.state.call;
      if (!c) return null;
      main.version('chats', 'contacts');
      const chat = client.chats.get(c.chatId);
      const name = chat ? client.chatTitle(chat) : '';
      const video = c.remoteVideo && c.phase !== 'ended';
      return (
        <div
          ref={screen}
          class={['call-screen', { 'remote-video': video }]}
          role="dialog"
          aria-modal="true"
          aria-label={name}
          data-phase={c.phase}
        >
          <audio autoplay ref={play(c.remote, c.remoteTracks, 'audio')} />
          <video class="remote" autoplay playsinline ref={play(c.remote, c.remoteTracks, 'video')} />
          <div class="peer">
            {!video && chat ? chatAvatar(client, chat) : null}
            <strong>{name}</strong>
            <span class="call-status" role="status">
              {status(c)}
            </span>
          </div>
          {c.camera && c.phase !== 'ended' ? (
            <video
              class="self"
              autoplay
              playsinline
              muted
              ref={play(c.local, c.local?.getTracks().length ?? 0, 'video')}
            />
          ) : null}
          {c.error && c.phase !== 'ended' ? <p class="call-notice">{c.error}</p> : null}
          <div class="call-controls">{controls(c)}</div>
        </div>
      );
    };
  },
});
