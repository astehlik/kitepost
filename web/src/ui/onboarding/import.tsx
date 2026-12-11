import { ref } from 'vue';
import { fileReader, readBackup } from '../../dc/backup';
import { DcClient } from '../../dc/client';
import { receiveBackup } from '../../dc/transfer';
import { parseTransfer, transferRelayUrl } from '../../dc/transfer-link';
import { t } from '../../i18n';
import { blockedByCsp, whenBlockedByCsp } from '../../net/csp';
import { BridgeBlocked, RelayNotAllowed } from '../../net/tlssocket';
import { irohDialUrl, LocalBridgeDown } from '../../net/route';
import { askLocalBridge, LocalBridgeRequired, localBridgeOffer, needsLocalBridge } from './local-bridge-offer';
import { runtime } from '../lib/config';
import { Store } from '../../store';
import { importKeypair, publicKeyInfo } from '../../wasm';
import { startMain } from '../main/MainView';
import { whileBusy } from '../lib/dom';
import { scanQr } from '../overlays/scanner';
import { forgetConnection, setupConnection } from './connection';
import { leaveSetupUrl } from './route';
import { message, bind } from './form';
import { onboarding } from './state';
import { Field } from '../components/Field';
import { pageOverlays } from '../overlays/host';
import { StepActions } from '../components/StepActions';

export function importView(store: Store, way: 'deltaChat' | 'otherBrowser', back?: () => void) {
  const status = ref<string>();
  const error = ref<string>();
  const busy = ref(false);
  const code = ref('');
  const backup = ref<HTMLInputElement>();
  const takeButton = ref<HTMLButtonElement>();
  const importButton = ref<HTMLButtonElement>();
  const localBridge = ref(false);
  /** Repeats the last import once the bridge on this computer is set up. */
  let retry: (() => unknown) | undefined;

  const importFrom = async (blob: Blob) => {
    const profile = await readBackup(fileReader(blob), blob.size, importKeypair, publicKeyInfo, text => {
      status.value = text;
    });
    // Asked before signing in: a transfer cannot be repeated once the other device stopped offering it.
    if (runtime.localBridge && !setupConnection.value.bridges.local) {
      const hosts = [profile.host, ...profile.extraRelays.map(r => r.host)];
      const refused = [...new Set(hosts.filter(h => !setupConnection.value.reaches(h)))];
      if (refused.length) await askLocalBridge(refused);
    }
    status.value = t('import.signingIn', { addr: profile.addr });
    return DcClient.importBackup(store, profile, setupConnection.value.bridges).catch(e => {
      if (e instanceof RelayNotAllowed || e instanceof BridgeBlocked || e instanceof LocalBridgeDown) throw e;
      throw new Error(t('import.loginFailed', { host: profile.host, error: message(e) }));
    });
  };
  const receiveFrom = async (transfer: string) => {
    let client: DcClient | undefined;
    let received = false;
    const relayUrl = transferRelayUrl(transfer);
    const host = relayUrl?.host ?? '?';
    const relayHost = relayUrl?.hostname.replace(/\.$/, '');
    if (
      relayHost &&
      runtime.localBridge &&
      !setupConnection.value.bridges.local &&
      !setupConnection.value.reaches(relayHost)
    )
      await askLocalBridge([relayHost]);
    const dialUrl = relayUrl ? await irohDialUrl(setupConnection.value.bridges, relayUrl.href) : undefined;
    // iroh retries a relay the CSP refuses until the user gives up.
    const blocked = new AbortController();
    if (!dialUrl) void whenBlockedByCsp(host).then(() => blocked.abort());
    status.value = t(way === 'deltaChat' ? 'import.connecting' : 'transfer.connecting');
    try {
      await receiveBackup(
        transfer,
        dialUrl,
        (got, total) => {
          received = true;
          status.value = t('import.receiving', { percent: total ? Math.min(100, Math.round((got / total) * 100)) : 0 });
        },
        async blob => {
          client = await importFrom(blob);
        },
        blocked.signal,
      );
    } catch (e) {
      if (received) throw e;
      console.warn('transfer failed', e);
      if (!(await blockedByCsp(host))) throw new Error(t('transfer.unreachable', { host }));
      if (runtime.localBridge) throw new LocalBridgeRequired(t('transfer.blockedLocal', { host }));
      throw new Error(t('transfer.blocked', { host }));
    }
    return client;
  };
  const run = async (button: HTMLButtonElement, job: () => Promise<DcClient | undefined>) => {
    error.value = undefined;
    localBridge.value = false;
    status.value = '';
    busy.value = true;
    try {
      const client = await whileBusy(button, job);
      if (client) {
        onboarding.transfer = undefined;
        onboarding.setupStore = undefined;
        forgetConnection();
        leaveSetupUrl();
        await startMain(client);
      }
    } catch (e) {
      error.value = message(e);
      localBridge.value = needsLocalBridge(e);
    } finally {
      status.value = undefined;
      busy.value = false;
    }
  };
  const scan = (ev: MouseEvent) =>
    run(ev.currentTarget as HTMLButtonElement, async () => {
      retry = undefined;
      const qr =
        way === 'deltaChat'
          ? await scanQr(pageOverlays(), t('import.scanTitle'), t('import.scanHint'), text => !!parseTransfer(text))
          : await scanQr(
              pageOverlays(),
              t('transfer.scanTitle'),
              t('transfer.scanHint'),
              text => !!parseTransfer(text),
            );
      return qr ? receiveFrom(parseTransfer(qr)!) : undefined;
    });
  const onFile = () => {
    const file = backup.value!.files?.[0];
    backup.value!.value = '';
    if (!file) return;
    retry = () => run(importButton.value!, () => importFrom(file));
    void retry();
  };
  const take = () =>
    run(takeButton.value!, async () => {
      retry = take;
      const parsed = parseTransfer(code.value);
      if (!parsed) throw new Error(t('transfer.invalid'));
      return receiveFrom(parsed);
    });
  if (way === 'otherBrowser' && onboarding.transfer) {
    code.value = onboarding.transfer;
    onboarding.transfer = undefined;
    setTimeout(() => void take());
  }

  return () => {
    const steps = (
      <ol class="steps">
        <li>{t(`way.${way}Export`)}</li>
        <li>{t('way.transfer')}</li>
        <li>{t('way.importHere')}</li>
      </ol>
    );
    const oneKey = <p class="hint">{t('way.oneKey')}</p>;
    const statusBox = (
      <div class="import-status">
        <p class="hint" hidden={status.value === undefined}>
          {status.value}
        </p>
        <p class="error" hidden={!error.value}>
          {error.value}
        </p>
        {localBridge.value ? localBridgeOffer(() => retry?.()) : null}
      </div>
    );
    const importButtonEl = (
      <button
        type="button"
        class={way === 'deltaChat' ? 'primary' : ''}
        ref={importButton}
        onClick={() => backup.value!.click()}
      >
        {t('import.file')}
      </button>
    );
    const scanButton = (
      <button type="button" onClick={scan}>
        {t(way === 'deltaChat' ? 'import.scan' : 'transfer.scan')}
      </button>
    );
    const fileInput = <input type="file" accept=".tar,application/x-tar" hidden ref={backup} onChange={onFile} />;
    const cls = busy.value ? 'way busy' : 'way';
    if (way === 'deltaChat') {
      return (
        <div class={cls}>
          <p>{t('way.deltaChatText')}</p>
          {steps}
          {oneKey}
          <div class="import">
            {statusBox}
            {fileInput}
          </div>
          <details class="fallback">
            <summary>{t('import.scanMore')}</summary>
            <p class="hint">{t('import.scanNote')}</p>
            <div class="row">{scanButton}</div>
          </details>
          <StepActions back={back}>{importButtonEl}</StepActions>
        </div>
      );
    }
    return (
      <div class={cls}>
        <p>{t('way.otherBrowserText')}</p>
        <div class="import">
          <Field label={t('transfer.pasteLabel')}>
            <input
              type="text"
              spellcheck="false"
              autocomplete="off"
              placeholder="https://…/#transfer=…"
              {...bind(code)}
              onKeydown={(ev: KeyboardEvent) => {
                if (ev.key === 'Enter') void take();
              }}
            />
          </Field>
          {statusBox}
          <div class="row">{scanButton}</div>
        </div>
        {oneKey}
        <details class="fallback">
          <summary>{t('transfer.orFile')}</summary>
          {steps}
          <div class="row">{importButtonEl}</div>
          {fileInput}
        </details>
        <StepActions back={back}>
          <button type="button" class="primary" ref={takeButton} onClick={() => void take()}>
            {t('transfer.take')}
          </button>
        </StepActions>
      </div>
    );
  };
}
