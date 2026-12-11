import { ref } from 'vue';
import { t } from '../../i18n';
import { RelayNotAllowed } from '../../net/tlssocket';
import { localBridgeDialog } from '../dialogs/local-bridge';
import { runtime } from '../lib/config';
import { pageOverlays } from '../overlays/host';

/** The bridge on this computer, once set up during the setup; the new profile keeps it. */
export const setupLocalBridge = ref<string>();

/** A new address on another relay, before the bridge on this computer is set up. */
export class LocalBridgeRequired extends Error {
  constructor() {
    super(t('localBridge.required'));
  }
}

/** Whether a failed setup can be repaired with a bridge on this computer. */
export const needsLocalBridge = (e: unknown) =>
  runtime.localBridge && (e instanceof RelayNotAllowed || e instanceof LocalBridgeRequired);

const setUp = (then?: () => unknown) =>
  localBridgeDialog(pageOverlays(), setupLocalBridge.value, url => {
    setupLocalBridge.value = url;
    void then?.();
  });

/**
 * Asks for the bridge on this computer when some of `hosts` need it and none is set up yet; resolves
 * once it is set up or the user closed the dialog.
 */
export function askLocalBridge(hosts: string[]) {
  return new Promise<void>(resolve => {
    localBridgeDialog(
      pageOverlays(),
      undefined,
      url => {
        setupLocalBridge.value = url;
      },
      { intro: () => t('localBridge.forRelays', { hosts: hosts.join(', ') }), onClose: resolve },
    );
  });
}

/** The button that sets up the bridge on this computer and then calls `retry`. */
export function localBridgeOffer(retry: () => unknown) {
  return (
    <div class="row">
      <button type="button" onClick={() => setUp(retry)}>
        {t('localBridge.use')}
      </button>
    </div>
  );
}

/** Points out before anything fails that other relays work through a bridge on this computer. */
export function localBridgeNote(intro = t('localBridge.otherRelays')) {
  if (!runtime.localBridge) return null;
  const url = setupLocalBridge.value;
  return (
    <p class="hint local-bridge-note">
      {url ? t('localBridge.inUse', { url }) : intro}{' '}
      <button type="button" class="link" onClick={() => setUp()}>
        {t(url ? 'localBridge.change' : 'localBridge.setUp')}
      </button>
    </p>
  );
}
