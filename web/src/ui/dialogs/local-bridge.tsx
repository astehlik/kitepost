import { ref } from 'vue';
import { t } from '../../i18n';
import { bridgeAnswers } from '../../net/policy';
import { CopyButton } from '../components/CopyButton';
import { Field } from '../components/Field';
import { LOCAL_BRIDGE_DEFAULT } from '../lib/config';
import { inputValue } from '../lib/dom';
import { dialog } from '../overlays/dialog';
import type { Overlays } from '../overlays/host';

const RELEASES = 'https://github.com/astehlik/postmaennche/releases/latest/download/';
const IMAGE = 'ghcr.io/astehlik/postmaennche-bridge:latest';
const DOCS = 'https://github.com/astehlik/postmaennche/blob/main/docs/local-bridge.md';

const SYSTEMS = {
  windows: 'Windows',
  'macos-arm64': 'macOS (Apple silicon)',
  'macos-x64': 'macOS (Intel)',
  'linux-x64': 'Linux (x86-64)',
  'linux-arm64': 'Linux (ARM64)',
  docker: 'Docker',
} as const;
type System = keyof typeof SYSTEMS;

function guessSystem(): System {
  const ua = navigator.userAgent;
  if (/Windows/.test(ua)) return 'windows';
  if (/Mac OS X|Macintosh/.test(ua)) return 'macos-arm64';
  if (/aarch64|arm64/i.test(ua)) return 'linux-arm64';
  return 'linux-x64';
}

const fileName = (system: Exclude<System, 'docker'>) =>
  system === 'windows' ? 'postmaennche-bridge-windows-x64.exe' : `postmaennche-bridge-${system}`;

function command(system: System, port: string, autostart: boolean) {
  const origin = location.origin;
  if (system === 'docker') {
    const mode = autostart ? '-d --restart unless-stopped' : '--rm';
    return `docker run ${mode} -p 127.0.0.1:${port}:${port} ${IMAGE} --origin ${origin} --host 0.0.0.0 --port ${port}`;
  }
  const file = fileName(system);
  const args = `--origin ${origin}${port === '8793' ? '' : ` --port ${port}`}${autostart ? ' --install' : ''}`;
  if (system === 'windows') return `& "$HOME\\Downloads\\${file}" ${args}`;
  // Browsers mark downloads as quarantined; macOS then refuses to start an unsigned program.
  const unquarantine = system.startsWith('macos') ? `xattr -c ${file} && ` : '';
  return `cd ~/Downloads && chmod +x ${file} && ${unquarantine}./${file} ${args}`;
}

/** How often the dialog looks for the bridge while it is open. */
const WATCH_INTERVAL = 2000;

/**
 * Explains how to start the bridge on this computer and checks it; `use` gets its address once it
 * answers. An address is taken as soon as the bridge starts there, unless it already answered when
 * the dialog opened: then the user is changing a running bridge.
 */
export function localBridgeDialog(
  ov: Overlays,
  current: string | undefined,
  use: (url: string) => unknown,
  o: { intro?: () => string; onClose?: () => void } = {},
) {
  const system = ref<System>(guessSystem());
  const autostart = ref(false);
  const url = ref(current ?? LOCAL_BRIDGE_DEFAULT);
  const found = ref(false);
  const watchError = ref<string>();
  const port = () => {
    try {
      return new URL(url.value).port || '8793';
    } catch {
      return '8793';
    }
  };
  const modal = dialog(
    ov,
    t('localBridge.title'),
    () => {
      const s = system.value;
      const cmd = command(s, port(), autostart.value);
      return (
        <div class="local-bridge">
          {o.intro ? <p>{o.intro()}</p> : null}
          <p>{t('localBridge.intro')}</p>
          <Field label={t('localBridge.system')}>
            <select
              value={s}
              onChange={(ev: Event) => {
                system.value = (ev.target as HTMLSelectElement).value as System;
              }}
            >
              {Object.entries(SYSTEMS).map(([value, label]) => (
                <option value={value}>{label}</option>
              ))}
            </select>
          </Field>
          <ol class="steps">
            {s === 'docker' ? null : (
              <li>
                {t('localBridge.download')}{' '}
                <a href={RELEASES + fileName(s)} rel="noopener noreferrer">
                  {fileName(s)}
                </a>
              </li>
            )}
            <li>
              {t(
                s === 'docker'
                  ? 'localBridge.runDocker'
                  : s === 'windows'
                    ? 'localBridge.runPowershell'
                    : 'localBridge.runTerminal',
              )}
              <label class="check">
                <input
                  type="checkbox"
                  checked={autostart.value}
                  onChange={(ev: Event) => {
                    autostart.value = (ev.target as HTMLInputElement).checked;
                  }}
                />
                {t('localBridge.autostart')}
              </label>
              <code class="command">{cmd}</code>
              <CopyButton label={t('localBridge.copy')} text={() => cmd} />
              {s === 'windows' ? <p class="hint">{t('localBridge.windowsWarning')}</p> : null}
            </li>
            <li>{t(autostart.value ? 'localBridge.runsInBackground' : 'localBridge.keepOpen')}</li>
          </ol>
          <Field label={t('localBridge.address')}>
            <input
              type="text"
              spellcheck="false"
              value={url.value}
              onInput={(ev: Event) => {
                url.value = inputValue(ev);
              }}
            />
          </Field>
          <p class={`local-bridge-watch ${watchError.value ? 'error' : found.value ? 'ok' : 'hint'}`} role="status">
            {watchError.value ?? t(found.value ? 'localBridge.found' : 'localBridge.waiting')}
          </p>
          <p class="hint">
            <a href={DOCS} target="_blank" rel="noopener noreferrer">
              {t('localBridge.more')}
            </a>
          </p>
        </div>
      );
    },
    [
      { label: t('cancel') },
      {
        label: t('localBridge.check'),
        primary: true,
        onClick: async () => {
          const address = url.value.trim();
          const state = await bridgeAnswers(address);
          if (state === 'down') throw new Error(t('localBridge.notReachable', { url: address }));
          if (state === 'old') throw new Error(t('localBridge.tooOld', { url: address }));
          clearInterval(timer);
          await use(address);
        },
      },
    ],
    {
      onClose: () => {
        clearInterval(timer);
        o.onClose?.();
      },
    },
  );
  let running = current;
  if (current)
    void bridgeAnswers(current).then(state => {
      if (state !== 'ok') running = undefined;
    });
  let checking = false;
  const timer = setInterval(() => {
    const address = url.value.trim();
    if (checking || found.value || address === running) return;
    checking = true;
    void bridgeAnswers(address)
      .then(async state => {
        if (url.value.trim() !== address || !modal.open || modal.element?.querySelector('[aria-busy]')) return;
        watchError.value = state === 'old' ? t('localBridge.tooOld', { url: address }) : undefined;
        if (state !== 'ok') return;
        found.value = true;
        clearInterval(timer);
        try {
          await use(address);
          modal.close();
        } catch (e) {
          watchError.value = e instanceof Error ? e.message : String(e);
        }
      })
      .finally(() => {
        checking = false;
      });
  }, WATCH_INTERVAL);
}
