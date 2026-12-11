import { ref, shallowRef, watch } from 'vue';
import { t } from '../../i18n';
import { relayAllowed } from '../../net/policy';
import type { Store } from '../../store';
import { Field } from '../components/Field';
import { StepActions } from '../components/StepActions';
import { localBridgeDialog } from '../dialogs/local-bridge';
import { Connection, runtime, serverConnection } from '../lib/config';
import { pageOverlays } from '../overlays/host';
import { bind, formJob } from './form';
import { leaveSetupUrl, setupStep, showStepInUrl } from './route';
import { screen } from './screen';
import { renderAccountSetup } from './setup';
import { onboarding } from './state';
import { renderPassphraseSetup } from './unlock';

const KEY = 'postmaennche-connection';

/** The connection a new profile gets; kept for the tab, so that a reload keeps it. */
export const setupConnection = shallowRef(serverConnection);

export const setLocalBridge = (url: string | undefined) => {
  setupConnection.value = setupConnection.value.withLocal(url);
};

const connect = (server: string, local: string | undefined) =>
  server === runtime.bridgeUrl
    ? serverConnection.withLocal(local)
    : Connection.of({ server }).then(c => c.withLocal(local));

export async function loadConnection() {
  let saved: { server?: unknown; local?: unknown } = {};
  try {
    saved = JSON.parse(sessionStorage.getItem(KEY) ?? '{}') as typeof saved;
  } catch {
    // Storage can be blocked.
  }
  setupConnection.value = await connect(
    typeof saved.server === 'string' && saved.server ? saved.server : runtime.bridgeUrl,
    runtime.localBridge && typeof saved.local === 'string' ? saved.local : undefined,
  );
  watch(setupConnection, c => {
    try {
      sessionStorage.setItem(KEY, JSON.stringify(c.bridges));
    } catch {
      // Storage can be blocked.
    }
  });
}

export function forgetConnection() {
  try {
    sessionStorage.removeItem(KEY);
  } catch {
    // Storage can be blocked.
  }
}

const inviteHost = () => onboarding.login?.addr.split('@')[1];

/** Asked only when there is something to choose; with an invite only when its relay needs it. */
export function connectionStepNeeded() {
  if (onboarding.transfer) return false;
  const c = setupConnection.value;
  const host = inviteHost();
  if (host) return runtime.localBridge && !relayAllowed(c.serverPolicy, host);
  return runtime.localBridge || !!c.serverPolicy?.hosts.length;
}

/** Opens the connection from a step of the profile setup; "Done" returns there. */
export function changeConnection(store: Store) {
  showStepInUrl('connection', { back: true });
  renderConnection(store);
}

function leaveConnection(store: Store) {
  if ((history.state as { back?: boolean } | null)?.back) return history.back();
  leaveSetupUrl();
  renderAccountSetup(store);
}

/** Before the passphrase, or with `store` when changed during the profile setup. */
export function renderConnection(store?: Store) {
  const server = setupConnection.value.bridges.server;
  const custom = ref(server === runtime.bridgeUrl ? '' : server);
  const form = formJob();
  const setUpLocal = () => localBridgeDialog(pageOverlays(), setupConnection.value.bridges.local, setLocalBridge);
  const submit = form.submit(async () => {
    const c = setupConnection.value;
    setupConnection.value = await connect(custom.value.trim() || runtime.bridgeUrl, c.bridges.local);
    if (store) return leaveConnection(store);
    // A step from elsewhere, e.g. the phone wizard's "Use the phone's profile instead", stays for after the passphrase.
    if (!setupStep()) showStepInUrl('passphrase', null, true);
    renderPassphraseSetup();
  });

  screen({ title: () => t(store ? 'connection.title' : 'welcome.title'), focus: '.step-forward button' }, () => {
    const c = setupConnection.value;
    const hosts = c.serverPolicy?.hosts ?? [];
    const local = c.bridges.local;
    const host = inviteHost();
    return (
      <form class={form.busy.value ? 'connection busy' : 'connection'} onSubmit={submit}>
        <p>{t('connection.intro')}</p>
        {hosts.length ? (
          [
            <p>{t('connection.onlyRelays')}</p>,
            <ul class="relay-list">
              {hosts.map(h => (
                <li>{h}</li>
              ))}
            </ul>,
          ]
        ) : (
          <p>{t('connection.anyRelay')}</p>
        )}
        {runtime.signup === 'invite' && runtime.defaultRelay && relayAllowed(c.serverPolicy, runtime.defaultRelay) ? (
          <p class="hint">{t('connection.invite', { host: runtime.defaultRelay })}</p>
        ) : null}
        {host && !c.reaches(host) ? <p class="notice">{t('connection.inviteRelay', { host })}</p> : null}
        {runtime.localBridge ? (
          <div class="local-bridge-choice">
            <p>{local ? t('localBridge.inUse', { url: local }) : t('connection.local')}</p>
            <div class="row">
              <button type="button" onClick={setUpLocal}>
                {t(local ? 'localBridge.change' : 'localBridge.use')}
              </button>
              {local ? (
                <button type="button" onClick={() => setLocalBridge(undefined)}>
                  {t('localBridge.remove')}
                </button>
              ) : null}
            </div>
          </div>
        ) : null}
        <details open={!!custom.value}>
          <summary>{t('setup.advanced')}</summary>
          <Field label={t('setup.bridge')} hint={t('setup.bridgeHint')}>
            <input type="text" spellcheck="false" placeholder={runtime.bridgeUrl} {...bind(custom)} />
          </Field>
        </details>
        {form.errorLine()}
        <StepActions>
          <button class="primary" type="submit">
            {t(store ? 'connection.done' : 'continue')}
          </button>
        </StepActions>
      </form>
    );
  });
}

/** A link from a profile setup step to the connection. */
export function connectionLink(store: Store, label: string) {
  return (
    <button type="button" class="link" onClick={() => changeConnection(store)}>
      {label}
    </button>
  );
}
