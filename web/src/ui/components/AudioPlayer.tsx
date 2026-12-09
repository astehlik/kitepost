import { defineComponent, onBeforeUnmount, ref, watch } from 'vue';
import { getLanguage, t } from '../../i18n';
import { ICONS } from '../icons';
import { nextPlaybackRate, playbackRate } from '../lib/playback-rate';
import { Icon } from './Icon';

/** Only one message plays at a time. */
let playing: HTMLAudioElement | undefined;

export function formatDuration(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export const AudioPlayer = defineComponent({
  props: {
    /** Unset while the file is loading. */
    src: String,
    /** Milliseconds from Chat-Duration; recordings of some browsers carry none themselves. */
    duration: Number,
    label: { type: String, required: true },
  },
  setup(props) {
    const audio = ref<HTMLAudioElement>();
    const paused = ref(true);
    const time = ref(0);
    const length = ref(0);
    const total = () => length.value || (props.duration ?? 0) / 1000;

    watch(playbackRate, rate => {
      if (audio.value) audio.value.playbackRate = rate;
    });
    onBeforeUnmount(() => {
      audio.value?.pause();
      if (playing === audio.value) playing = undefined;
    });

    function toggle() {
      const a = audio.value;
      if (!a) return;
      if (!a.paused) return a.pause();
      if (playing && playing !== a) playing.pause();
      playing = a;
      a.playbackRate = playbackRate.value;
      void a.play();
    }

    const rate = () =>
      `${new Intl.NumberFormat(getLanguage(), { maximumFractionDigits: 1 }).format(playbackRate.value)}×`;

    return () => {
      const ready = !!props.src;
      const started = !paused.value || time.value > 0;
      return (
        <div class={`audio-player${ready ? '' : ' loading'}`}>
          <button
            type="button"
            class="toggle"
            disabled={!ready}
            title={t(paused.value ? 'audio.play' : 'audio.pause')}
            aria-label={`${t(paused.value ? 'audio.play' : 'audio.pause')}: ${props.label}`}
            onClick={toggle}
          >
            <Icon d={paused.value ? ICONS.play : ICONS.pause} />
          </button>
          <input
            type="range"
            min="0"
            max={total() || 1}
            step="any"
            value={time.value}
            disabled={!ready || !total()}
            aria-label={t('audio.position')}
            onInput={(ev: Event) => {
              const v = Number((ev.target as HTMLInputElement).value);
              time.value = v;
              if (audio.value) audio.value.currentTime = v;
            }}
          />
          <span class="time">{formatDuration(started ? time.value : total())}</span>
          <button
            type="button"
            class="rate"
            title={t('audio.speed')}
            aria-label={`${t('audio.speed')}: ${rate()}`}
            onClick={nextPlaybackRate}
          >
            {rate()}
          </button>
          {ready ? (
            <audio
              ref={audio}
              src={props.src}
              preload="metadata"
              onLoadedmetadata={(ev: Event) => {
                const d = (ev.target as HTMLAudioElement).duration;
                if (Number.isFinite(d)) length.value = d;
              }}
              onDurationchange={(ev: Event) => {
                const d = (ev.target as HTMLAudioElement).duration;
                if (Number.isFinite(d)) length.value = d;
              }}
              onTimeupdate={(ev: Event) => (time.value = (ev.target as HTMLAudioElement).currentTime)}
              onPlay={() => (paused.value = false)}
              onPause={() => (paused.value = true)}
              onEnded={(ev: Event) => {
                (ev.target as HTMLAudioElement).currentTime = 0;
                time.value = 0;
              }}
            />
          ) : null}
        </div>
      );
    };
  },
});
