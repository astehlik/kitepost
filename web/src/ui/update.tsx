import { t } from '../i18n';
import { createApp, ref } from 'vue';
import { chunkIntegrity, differs, INTEGRITY_EVENT, reportIntegrityFailure } from '../integrity';

const CHECK_INTERVAL = 15 * 60_000;

// Built file names carry content hashes, so they change with every deployed version.
function assetsOf(doc: Document): string {
  return [...doc.querySelectorAll('script[type=module][src], link[rel=stylesheet][href]')]
    .map(el => new URL(el.getAttribute('src') ?? el.getAttribute('href') ?? '', document.baseURI).pathname)
    .sort()
    .join(' ');
}

// Taken at startup, before lazily loaded chunks add their own stylesheets.
const running = assetsOf(document);
let bar: HTMLElement | undefined;
// A blocked file outranks a new version: reloading may not help then.
const kind = ref<'update' | 'integrity'>('update');

export async function checkForUpdate() {
  if (bar || !running) return;
  try {
    const res = await fetch(new URL('index.html', document.baseURI), { cache: 'no-store' });
    if (!res.ok) return;
    const latest = assetsOf(new DOMParser().parseFromString(await res.text(), 'text/html'));
    if (latest && latest !== running) showBar('update');
  } catch {
    // Offline: the next trigger checks again.
  }
}

function showBar(next: 'update' | 'integrity') {
  if (next === 'integrity') kind.value = next;
  if (bar) return;
  bar = document.createElement('div');
  bar.className = 'update-bar';
  bar.setAttribute('role', 'status');
  createApp({
    render: () => [
      kind.value === 'integrity' ? (
        <span>
          <strong>{t('integrity.blocked')}</strong> <small>{t('integrity.hint')}</small>
        </span>
      ) : (
        <span>
          <strong>{t('update.available')}</strong> <small>{t('update.hint')}</small>
        </span>
      ),
      <button class="primary" onClick={() => location.reload()}>
        {t('update.reload')}
      </button>,
    ],
  }).mount(bar);
  document.body.prepend(bar);
}

/** Tells a chunk that differs from the build apart from one that is gone after a deploy. */
async function preloadFailed(error: unknown) {
  // Chromium and Firefox name the module's URL in the message.
  const url = /https?:\/\/\S+?\.js\b/.exec(String(error))?.[0];
  const integrity = url ? chunkIntegrity().get(url) : undefined;
  if (url && integrity && (await differs(url, integrity))) reportIntegrityFailure();
  else await checkForUpdate();
}

export function watchForUpdates() {
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) void checkForUpdate();
  });
  // Files of the old version are gone after a deploy, so lazy loading fails until a reload.
  window.addEventListener('vite:preloadError', ev => void preloadFailed((ev as Event & { payload?: unknown }).payload));
  window.addEventListener(INTEGRITY_EVENT, () => showBar('integrity'));
  setInterval(() => void checkForUpdate(), CHECK_INTERVAL);
}
