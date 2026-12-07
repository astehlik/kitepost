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
  applyTheme();
  onboarding.login = takeLoginFromUrl();
  onboarding.transfer = takeTransferFromUrl();
  await loadRuntimeConfig();
  if (!(await Store.exists())) return renderPassphraseSetup();
  const remembered = await Store.unlockRemembered();
  if (remembered) await openStore(remembered);
  else renderUnlock();
}

export async function openStore(store: Store) {
  const share = ref<number>();
  // Short loads would only flash the screen.
  const timer = setTimeout(() => renderLoading(share), 300);
  const client = await initCore()
    .then(() =>
      DcClient.load(store, s => {
        share.value = s;
      }),
    )
    .finally(() => clearTimeout(timer));
  if (!client) return renderAccountSetup(store);
  // The dialog belongs to the main view, which must be shown first.
  await startMain(client);
  if (onboarding.transfer) {
    onboarding.transfer = undefined;
    textDialog(pageOverlays(), t('transfer.title'), t('transfer.hasProfile'), [{ label: t('ok'), primary: true }]);
  }
}
