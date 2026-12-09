import { shallowRef } from 'vue';

const PLAYBACK_RATE = 'postmaennche-playback-rate';

export const PLAYBACK_RATES = [1, 1.5, 2] as const;

function saved(): number {
  try {
    const rate = Number(localStorage.getItem(PLAYBACK_RATE));
    return PLAYBACK_RATES.find(r => r === rate) ?? 1;
  } catch {
    return 1;
  }
}

/** The speed last chosen for audio in this browser, shared by all players. */
export const playbackRate = shallowRef<number>(saved());

export function nextPlaybackRate() {
  const rate = PLAYBACK_RATES[(PLAYBACK_RATES.indexOf(playbackRate.value as 1) + 1) % PLAYBACK_RATES.length];
  playbackRate.value = rate;
  try {
    if (rate === 1) localStorage.removeItem(PLAYBACK_RATE);
    else localStorage.setItem(PLAYBACK_RATE, String(rate));
  } catch {
    // Storage can be blocked; the choice then lasts until the page is reloaded.
  }
}
