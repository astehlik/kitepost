import { defineComponent, onBeforeUnmount, reactive, ref, watchEffect, type PropType } from 'vue';
import type { DcClient } from '../../dc/client';
import { createHandoff, handoffState, HandoffTooLarge } from '../../dc/handoff';
import { provideBackup } from '../../dc/transfer';
import { instanceOf, transferLink } from '../../dc/transfer-link';
import { whenBlockedByCsp } from '../../net/csp';
import { irohDialUrl, LocalBridgeDown, LocalBridgeTooOld } from '../../net/route';
import { t } from '../../i18n';
import { handoffBase } from '../lib/config';
import { dialog } from '../overlays/dialog';
import { QrCode } from '../components/QrCode';
import { CopyButton } from '../components/CopyButton';
import { selectAll, inputValue } from '../lib/dom';
import { Field } from '../components/Field';
import { useOverlays, type Overlays } from '../overlays/host';

type Handoff =
  | { step: 'preparing' | 'fetched' | 'expired' | 'failed' }
  | { step: 'uploading'; percent: number }
  | { step: 'shown'; url: string }
  | { step: 'tooLarge'; size: number; max: number };

/** For Delta Chat apps that add a second device through the relay's iroh relay; `none` without one. */
type SecondDevice =
  | { step: 'none' }
  | { step: 'done' }
  | { step: 'offer'; relayUrl: string; failed?: boolean; error?: string }
  | { step: 'running'; relayUrl: string; stop: AbortController; status: string; qr?: string };

/**
 * Aborts `stop` once the CSP refuses the iroh relay that the transfer connects to directly; iroh
 * would retry it and show a code that nobody can reach. Returns whether it did.
 */
function abortWhenBlocked(relayUrl: string, dialUrl: string | undefined, stop: AbortController) {
  let blocked = false;
  if (!dialUrl)
    void whenBlockedByCsp(new URL(relayUrl).host).then(() => {
      blocked = true;
      stop.abort();
    });
  return () => blocked;
}

const blockedText = (relayUrl: string) => t('transfer.sendBlocked', { host: new URL(relayUrl).host });

/** A QR code that moves this profile to Delta Chat on a phone; polling stops when it is unmounted. */
export const PhoneSetup = defineComponent({
  props: {
    client: { type: Object as PropType<DcClient>, required: true },
    /** The phone saved the profile file, which it still has to restore. */
    fetched: { type: Function as PropType<() => void>, required: true },
    /** A backup was exported instead, because the profile is too large for the code. */
    exported: { type: Function as PropType<() => void>, required: true },
    /** A patched Delta Chat took the profile as a second device; nothing is left to do. */
    transferred: { type: Function as PropType<() => void>, required: true },
    /** Whether the handoff code is on screen, not the one for a second device. */
    codeShown: { type: Function as PropType<(shown: boolean) => void>, required: true },
  },
  setup(props) {
    const ov = useOverlays();
    const { client } = props;
    const unmounted = new AbortController();
    onBeforeUnmount(() => unmounted.abort());
    const handoff = ref<Handoff>({ step: 'preparing' });
    const second = ref<SecondDevice>({ step: 'none' });

    async function show() {
      handoff.value = { step: 'preparing' };
      try {
        const created = await createHandoff(handoffBase(), client, share => {
          handoff.value = { step: 'uploading', percent: Math.round(share * 100) };
        });
        handoff.value = { step: 'shown', url: created.url };
        while (!unmounted.signal.aborted) {
          await new Promise(r => setTimeout(r, 2000));
          if (unmounted.signal.aborted) return;
          const state = await handoffState(created).catch(() => 'waiting');
          if (state === 'fetched') {
            void client.markSecured();
            handoff.value = { step: 'fetched' };
            props.fetched();
            return;
          }
          if (state === 'expired') {
            handoff.value = { step: 'expired' };
            return;
          }
        }
      } catch (e) {
        console.warn('handoff failed', e);
        handoff.value =
          e instanceof HandoffTooLarge ? { step: 'tooLarge', size: e.size, max: e.max } : { step: 'failed' };
      }
    }

    async function startSecond(relayUrl: string) {
      const stop = new AbortController();
      const abort = () => stop.abort();
      unmounted.signal.addEventListener('abort', abort, { once: true });
      const running = reactive({
        step: 'running' as const,
        relayUrl,
        stop,
        status: t('phone.preparing'),
        qr: undefined as string | undefined,
      });
      second.value = running;
      let blocked: (() => boolean) | undefined;
      try {
        const dialUrl = await irohDialUrl(client.config.bridges, relayUrl);
        blocked = abortWhenBlocked(relayUrl, dialUrl, stop);
        const { blob } = await client.exportBackup();
        await provideBackup(
          relayUrl,
          dialUrl,
          blob,
          qr => {
            running.qr = qr;
            running.status = t('phone.waitingPhone');
          },
          (sent, total) => {
            running.status = t('phone.sending', { percent: Math.round((sent / total) * 100) });
          },
          stop.signal,
        );
        void client.markSecured();
        second.value = { step: 'done' };
        props.transferred();
      } catch (e) {
        if (blocked?.()) {
          second.value = { step: 'offer', relayUrl, failed: true, error: blockedText(relayUrl) };
          return;
        }
        if (stop.signal.aborted) return;
        console.warn('second device transfer failed', e);
        second.value = { step: 'offer', relayUrl, failed: true };
      } finally {
        unmounted.signal.removeEventListener('abort', abort);
      }
    }

    watchEffect(() =>
      props.codeShown(
        handoff.value.step === 'shown' && second.value.step !== 'running' && second.value.step !== 'done',
      ),
    );
    void show();
    void client.irohRelay().then(
      relayUrl => {
        if (relayUrl && !unmounted.signal.aborted) second.value = { step: 'offer', relayUrl };
      },
      () => {},
    );

    function handoffBox() {
      const s = handoff.value;
      const newCode = (
        <button type="button" onClick={() => void show()}>
          {t('phone.newCode')}
        </button>
      );
      const mb = (n: number) => String(Math.ceil(n / 1024 / 1024));
      switch (s.step) {
        case 'preparing':
          return <p class="hint">{t('phone.preparing')}</p>;
        case 'uploading':
          return <p class="hint">{t('phone.uploading', { percent: s.percent })}</p>;
        case 'shown':
          return [<QrCode text={s.url} />, <p class="hint">{t('phone.waiting')}</p>];
        case 'fetched':
          return <p class="ok">{t('phone.transferred')}</p>;
        case 'expired':
          return [<p>{t('phone.expired')}</p>, newCode];
        case 'tooLarge':
          return [
            <p class="error">{t('phone.tooLarge', { size: mb(s.size), max: mb(s.max) })}</p>,
            <button type="button" onClick={() => exportDialog(ov, client, props.exported)}>
              {t('profile.export')}
            </button>,
          ];
        case 'failed':
          return [<p class="error">{t('phone.failed')}</p>, newCode];
      }
    }

    function secondBox() {
      const s = second.value;
      if (s.step === 'none') return null;
      if (s.step === 'done') return <p class="ok">{t('phone.transferred')}</p>;
      if (s.step === 'offer')
        return [
          s.failed ? <p class="error">{s.error ?? t('phone.transferFailed')}</p> : null,
          <details class="fallback">
            <summary>{t('phone.secondDeviceMore')}</summary>
            <p class="hint">{t('phone.secondDeviceNote')}</p>
            <button type="button" onClick={() => void startSecond(s.relayUrl)}>
              {t('phone.secondDevice')}
            </button>
          </details>,
        ];
      const back = () => {
        s.stop.abort();
        second.value = { step: 'offer', relayUrl: s.relayUrl };
      };
      const qr = s.qr;
      return [
        <p>{t('phone.secondDeviceScan')}</p>,
        qr
          ? [
              <QrCode text={qr} />,
              <p>
                <CopyButton label={t('phone.copyCode')} text={() => qr} />
              </p>,
            ]
          : null,
        <p class="hint">{s.status}</p>,
        <p>
          <button type="button" class="link" onClick={back}>
            {t('phone.cameraCode')}
          </button>
        </p>,
      ];
    }

    return () => {
      const step = second.value.step;
      return (
        <div>
          <div hidden={step === 'running' || step === 'done'}>
            <p>{t('phone.text')}</p>
            <div class="phone-setup">{handoffBox()}</div>
          </div>
          <div class="phone-setup second-device" hidden={step === 'none'}>
            {secondBox()}
          </div>
        </div>
      );
    };
  },
});

const TRANSFER_BASE = 'postmaennche.transferBase';

/** Offers the profile to another Postmännche, or a patched Delta Chat, through the relay's iroh relay. */
const Transfer = defineComponent({
  props: { client: { type: Object as PropType<DcClient>, required: true } },
  setup(props) {
    const { client } = props;
    const own = new URL('./', location.href).href;
    const base = ref(localStorage.getItem(TRANSFER_BASE) ?? own);
    const code = ref('');
    const status = ref<{ class: 'hint' | 'ok' | 'error'; text: string; retry?: boolean }>({
      class: 'hint',
      text: t('phone.preparing'),
    });
    let stop = new AbortController();
    onBeforeUnmount(() => stop.abort());

    const link = () => {
      try {
        return transferLink(base.value.trim(), code.value);
      } catch {
        return undefined;
      }
    };
    function remember(url: string) {
      if (instanceOf(url) === instanceOf(own)) localStorage.removeItem(TRANSFER_BASE);
      else localStorage.setItem(TRANSFER_BASE, base.value.trim());
    }

    async function start() {
      stop = new AbortController();
      status.value = { class: 'hint', text: t('phone.preparing') };
      let relayUrl: string | undefined;
      let blocked: (() => boolean) | undefined;
      try {
        relayUrl = await client.irohRelay().catch(() => undefined);
        if (!relayUrl) {
          status.value = { class: 'hint', text: t('transfer.unsupported') };
          return;
        }
        const dialUrl = await irohDialUrl(client.config.bridges, relayUrl);
        blocked = abortWhenBlocked(relayUrl, dialUrl, stop);
        const { blob } = await client.exportBackup();
        await provideBackup(
          relayUrl,
          dialUrl,
          blob,
          c => {
            code.value = c;
            const url = link();
            if (url) remember(url);
            status.value = { class: 'hint', text: t('transfer.waiting') };
          },
          (sent, total) => {
            status.value = { class: 'hint', text: t('phone.sending', { percent: Math.round((sent / total) * 100) }) };
          },
          stop.signal,
        );
        if (stop.signal.aborted) return;
        void client.markSecured();
        code.value = '';
        status.value = { class: 'ok', text: t('transfer.done') };
      } catch (e) {
        if (relayUrl && blocked?.()) {
          code.value = '';
          status.value = { class: 'error', text: blockedText(relayUrl) };
          return;
        }
        if (stop.signal.aborted) return;
        console.warn('transfer failed', e);
        code.value = '';
        const bridge = e instanceof LocalBridgeDown || e instanceof LocalBridgeTooOld;
        status.value = { class: 'error', text: bridge ? e.message : t('transfer.failed'), retry: true };
      }
    }
    void start();

    return () => {
      const url = code.value ? link() : undefined;
      const s = status.value;
      return (
        <div class="invite transfer">
          <p>{t('transfer.text')}</p>
          <div class="transfer-code" hidden={!code.value}>
            {url ? <QrCode text={url} /> : <div class="qr" hidden />}
            <input
              type="text"
              readonly
              aria-label={t('transfer.link')}
              value={url ?? ''}
              hidden={!url}
              onFocus={selectAll}
            />
            <div class="row">
              {url ? <CopyButton label={t('transfer.copyLink')} text={() => url} /> : null}
              <CopyButton label={t('transfer.copyCode')} text={() => code.value} />
            </div>
            <Field label={t('transfer.instance')} hint={t('transfer.instanceHint')}>
              <input
                type="text"
                inputmode="url"
                spellcheck="false"
                value={base.value}
                onInput={(ev: Event) => {
                  base.value = inputValue(ev);
                  const u = link();
                  if (code.value && u) remember(u);
                }}
              />
            </Field>
            <p class="warning callout" hidden={!url || instanceOf(url) === instanceOf(own)}>
              {t('transfer.foreign')}
            </p>
            <p class="error" hidden={!code.value || !!url}>
              {t('transfer.badBase')}
            </p>
          </div>
          <p class={s.class}>{s.text}</p>
          {s.retry ? (
            <button type="button" onClick={() => void start()}>
              {t('phone.newCode')}
            </button>
          ) : null}
        </div>
      );
    };
  },
});

export function transferDialog(ov: Overlays, client: DcClient) {
  dialog(ov, t('transfer.title'), () => <Transfer client={client} />, [{ label: t('close') }]);
}

export function exportDialog(ov: Overlays, client: DcClient, done?: () => void) {
  dialog(
    ov,
    t('export.title'),
    () => (
      <div>
        <p>{t('export.text')}</p>
        <p class="warning">{t('export.warning')}</p>
      </div>
    ),
    [
      { label: t('cancel') },
      {
        label: t('export.download'),
        primary: true,
        onClick: async () => {
          const { blob, filename } = await client.exportBackup();
          const url = URL.createObjectURL(blob);
          Object.assign(document.createElement('a'), { href: url, download: filename }).click();
          setTimeout(() => URL.revokeObjectURL(url), 60_000);
          await client.markSecured();
          done?.();
        },
      },
    ],
  );
}
