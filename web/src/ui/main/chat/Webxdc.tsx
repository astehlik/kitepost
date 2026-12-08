import { defineComponent, shallowRef, type PropType, type VNodeChild } from 'vue';
import type { DcClient } from '../../../dc/client';
import type { Attachment, Message } from '../../../dc/types';
import type { WebxdcApp } from '../../../dc/webxdc';
import { toBase64 } from '../../../dc/base64';
import { t } from '../../../i18n';
import { ICONS } from '../../icons';
import { IconButton } from '../../components/IconButton';
import { errorDialog, showModal } from '../../overlays/dialog';
import { useOverlays, type Overlays } from '../../overlays/host';
import { useMain } from '../state';

/** The name of an app in the UI's language. */
export function appTitle(app: WebxdcApp): string {
  return app.dir.startsWith('webxdc/poll-') ? t('webxdc.poll') : app.name;
}

/** Sends the original archive of `app` to a chat, which starts a new instance there. */
export async function startApp(client: DcClient, chatId: string, app: WebxdcApp) {
  const response = await fetch(app.xdc, { integrity: app.integrity });
  if (!response.ok) throw new Error(`${app.xdc}: HTTP ${response.status}`);
  const data = new Uint8Array(await response.arrayBuffer());
  await client.sendText(chatId, '', {
    filename: app.xdc.split('/').pop()!,
    mime: 'application/webxdc+zip',
    data_b64: toBase64(data),
  });
}

/**
 * Runs an app Kitepost ships in a sandboxed frame. It has an opaque origin and its CSP lets only
 * the app's own code run; it reaches the instance only through these messages.
 */
export async function openApp(ov: Overlays, client: DcClient, id: string, app: WebxdcApp) {
  const self = await client.webxdcSelf(id);
  let frame: HTMLIFrameElement | undefined;
  let serial = 0;
  let listening = false;
  let pushing = Promise.resolve();
  const push = (initial: boolean) => {
    pushing = pushing
      .then(async () => {
        const updates = await client.webxdcUpdates(id, serial);
        if (!frame?.contentWindow || (!updates.length && !initial)) return;
        serial = updates.at(-1)?.serial ?? serial;
        frame.contentWindow.postMessage({ updates, initial }, '*');
      })
      .catch(e => console.warn('webxdc updates not delivered', e));
  };
  const onMessage = (ev: MessageEvent) => {
    if (!frame || ev.source !== frame.contentWindow) return;
    const data = ev.data as { type?: unknown; serial?: unknown; update?: unknown } | null;
    if (data?.type === 'listen') {
      serial = Math.max(0, Math.floor(Number(data.serial)) || 0);
      listening = true;
      push(true);
    } else if (data?.type === 'update') {
      void client.sendWebxdcUpdate(id, data.update).catch(e => errorDialog(ov, e));
    }
  };
  const onChange = (ev: Event) => {
    if (listening && (ev as CustomEvent<string>).detail === `webxdc:${id}`) push(false);
  };
  addEventListener('message', onMessage);
  client.addEventListener('change', onChange);
  const modal = showModal(
    ov,
    {
      class: 'dialog webxdc-app',
      label: appTitle(app),
      onClose: () => {
        removeEventListener('message', onMessage);
        client.removeEventListener('change', onChange);
      },
    },
    () => [
      <header>
        {app.icon ? <img src={app.icon} alt="" /> : null}
        <h2>{appTitle(app)}</h2>
        <IconButton class="icon-button" d={ICONS.close} label={t('close')} onClick={() => modal.close()} />
      </header>,
      <iframe
        ref={(el: unknown) => (frame = el instanceof HTMLIFrameElement ? el : undefined)}
        title={appTitle(app)}
        sandbox="allow-scripts"
        allow=""
        referrerpolicy="no-referrer"
        src={`${app.dir}index.html?${new URLSearchParams(self)}`}
      />,
    ],
  );
}

/** A webxdc instance in the chat; apps Kitepost does not ship stay a file to download. */
export const WebxdcCard = defineComponent({
  props: {
    m: { type: Object as PropType<Message>, required: true },
    a: { type: Object as PropType<Attachment>, required: true },
    file: { type: Function as PropType<() => VNodeChild>, required: true },
  },
  setup(props) {
    const ov = useOverlays();
    const { client } = useMain();
    const app = shallowRef<WebxdcApp | null>();
    void client.webxdcApp(props.a).then(found => (app.value = found ?? null));
    return () => {
      const { m } = props;
      const found = app.value;
      if (found === undefined) return <div class="attachment" />;
      if (!found)
        return (
          <div class="attachment">
            {props.file()}
            <small class="webxdc-unsupported">{t('webxdc.unsupported')}</small>
          </div>
        );
      return (
        <div class="attachment">
          <button
            type="button"
            class="webxdc"
            disabled={!m.id.includes('@')}
            onClick={() => void openApp(ov, client, m.id, found).catch(e => errorDialog(ov, e))}
          >
            {found.icon ? <img src={found.icon} alt="" /> : null}
            <span class="names">
              <strong>{m.webxdc?.document || appTitle(found)}</strong>
              <small>{m.webxdc?.summary || t('webxdc.open')}</small>
            </span>
          </button>
        </div>
      );
    };
  },
});
