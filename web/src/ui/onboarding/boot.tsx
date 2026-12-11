import { ref } from 'vue';
import { DcClient } from '../../dc/client';
import { parseTransfer } from '../../dc/transfer-link';
import { t } from '../../i18n';
import { Store } from '../../store';
import { startMain } from '../main/MainView';
import { loadRuntimeConfig } from '../lib/config';
import { applyTheme } from '../lib/theme';
import { textDialog } from '../overlays/dialog';
import { renderPassphraseSetup, renderUnlock } from './unlock';
import { renderAccountSetup } from './setup';
import { connectionStepNeeded, loadConnection, renderConnection } from './connection';
import { setupStep } from './route';
import { onboarding, type Login } from './state';
import { initCore } from '../../wasm';
import { renderLoading } from './loading';
import { pageOverlays } from '../overlays/host';

// Credentials from an invite page arrive in the fragment, which never reaches a server.
function takeLoginFromUrl(): Login | undefined {
  const m = /[#&]login=([^&]+)/.exec(location.hash);
  if (!m) return undefined;
  history.replaceState(null, '', location.pathname + location.search);
  try {
    const [target, query = ''] = decodeURIComponent(m[1])
      .replace(/^dclogin:(\/\/)?/i, '')
      .split('?', 2);
    const addr = decodeURIComponent(target.replace(/\/$/, '')).trim().toLowerCase();
    const password = new URLSearchParams(query).get('p') ?? '';
    return /^[^@\s]+@[^@\s]+$/.test(addr) && password ? { addr, password } : undefined;
  } catch {
    return undefined;
  }
}

function takeTransferFromUrl(): string | undefined {
  if (!location.hash.includes('transfer=')) return undefined;
  const code = parseTransfer(location.hash);
  history.replaceState(null, '', location.pathname + location.search);
  return code;
}

export async function boot() {
  // A link opened in a tab that already shows Postmännche only changes the fragment; boot() reads it.
  addEventListener('hashchange', () => {
    if (/[#&](login|transfer)=/.test(location.hash)) location.reload();
  });
  applyTheme();
  onboarding.login = takeLoginFromUrl();
  onboarding.transfer = takeTransferFromUrl();
  await loadRuntimeConfig();
  loadConnection();
  if (!(await Store.exists()))
    return setupStep() === 'passphrase' || !connectionStepNeeded() ? renderPassphraseSetup() : renderConnection();
  const remembered = await Store.unlockRemembered();
  if (remembered) await openStore(remembered);
  else renderUnlock();
}

/** `onFailure` gets the error when the loading screen has already replaced the caller's form. */
export async function openStore(store: Store, onFailure?: (e: unknown) => void) {
  const share = ref<number>();
  let loading = false;
  // Short loads would only flash the screen.
  const timer = setTimeout(() => {
    loading = true;
    renderLoading(share);
  }, 300);
  let client: DcClient | undefined;
  try {
    client = await initCore().then(() =>
      DcClient.load(store, s => {
        share.value = s;
      }),
    );
  } catch (e) {
    if (!loading || !onFailure) throw e;
    return onFailure(e);
  } finally {
    clearTimeout(timer);
  }
  if (!client) return renderAccountSetup(store);
  // The dialog belongs to the main view, which must be shown first.
  await startMain(client);
  if (onboarding.transfer) {
    onboarding.transfer = undefined;
    textDialog(pageOverlays(), t('transfer.title'), t('transfer.hasProfile'), [{ label: t('ok'), primary: true }]);
  }
}
