import { t } from '../../i18n';
import { RelayNotAllowed } from '../../net/tlssocket';
import { localBridgeDialog } from '../dialogs/local-bridge';
import { runtime } from '../lib/config';
import { setLocalBridge, setupConnection } from './connection';
import { pageOverlays } from '../overlays/host';

/** A new address on another relay, before the bridge on this computer is set up. */
export class LocalBridgeRequired extends Error {
  constructor(message = t('localBridge.required')) {
    super(message);
  }
}

/** Whether a failed setup can be repaired with a bridge on this computer. */
export const needsLocalBridge = (e: unknown) =>
  runtime.localBridge && (e instanceof RelayNotAllowed || e instanceof LocalBridgeRequired);

const setUp = (then?: () => unknown) =>
  localBridgeDialog(pageOverlays(), setupConnection.value.bridges.local, url => {
    setLocalBridge(url);
    void then?.();
  });

/**
 * Asks for the bridge on this computer when some of `hosts` need it and none is set up yet; resolves
 * once it is set up or the user closed the dialog.
 */
export function askLocalBridge(hosts: string[]) {
  return new Promise<void>(resolve => {
    localBridgeDialog(pageOverlays(), undefined, setLocalBridge, {
      intro: () => t('localBridge.forRelays', { hosts: hosts.join(', ') }),
      onClose: resolve,
    });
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
