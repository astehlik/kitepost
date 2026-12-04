import { defineComponent, onBeforeUnmount, type PropType } from 'vue';
import type { Chat, Message } from '../../../dc/types';
import { t } from '../../../i18n';
import type { AttachmentData } from '../../../wasm';
import { base64ToBlob } from '../../lib/encoding';
import { formatTime } from '../../lib/format';
import { popover } from '../../overlays/popover';
import { ICONS } from '../../icons';
import { splitLinks } from '../../lib/links';
import { sendErrorKind } from '../../lib/send-error';
import { avatarDataUrl } from '../../../dc/avatar';
import { useMain } from '../state';
import { useChatActions } from './actions';
import { Icon } from '../../components/Icon';
import { IconButton } from '../../components/IconButton';
import { MetaMark } from '../../components/MetaMark';
import { StateMark } from '../../components/StateMark';
import { Avatar } from '../../components/Avatar';
import type { DcClient } from '../../../dc/client';
import { authorName, originChat } from '../../lib/chat';
import { busyClick } from '../../overlays/dialog';
import { confirmLink } from '../../dialogs/chat';
import { lightbox } from '../../overlays/lightbox';
import { mediaFiles, mediaKind, vcardOf } from '../../lib/media';

type ObjectUrl = { url: string; blob: Blob };

/** One object URL per attachment for the lifetime of the message, revoked when it goes away. */
function useObjectUrls() {
  const urls = new Map<AttachmentData, ObjectUrl>();
  onBeforeUnmount(() => { for (const u of urls.values()) URL.revokeObjectURL(u.url); });
  return (attachments: AttachmentData[], mime: (a: AttachmentData) => string) => {
    for (const [a, u] of urls) {
      if (attachments.includes(a)) continue;
      URL.revokeObjectURL(u.url);
      urls.delete(a);
    }
    return (a: AttachmentData) => {
      let u = urls.get(a);
      if (!u) {
        const blob = base64ToBlob(a.data_b64, mime(a));
        u = { blob, url: URL.createObjectURL(blob) };
        urls.set(a, u);
      }
      return u;
    };
  };
}

function Text({ text, openAddress }: { text: string; openAddress: (addr: string, ev: Event) => void }) {
  return <div class="text">{splitLinks(text).map(({ text, href, addr, suspicious }) => !href ? text : addr
    ? <a class="link" href={href} onClick={(ev: MouseEvent) => openAddress(addr, ev)}>{text}</a>
    : <a class="link" href={href} target="_blank" rel="noopener noreferrer"
      onClick={suspicious ? (ev: MouseEvent) => { ev.preventDefault(); confirmLink(href); } : undefined}>{text}</a>)}</div>;
}

/** Who reacted, like WhatsApp's overlay on a tap on the reactions; the own one can be removed there. */
function openReactedBy(client: DcClient, anchor: HTMLElement, m: Message, remove?: () => Promise<unknown>) {
  const entries = Object.entries(m.reactions).sort(([a], [b]) => Number(b === 'self') - Number(a === 'self'));
  const close = popover(anchor, () => <ul class="reacted-by" aria-label={t('info.reactions')}>
    {entries.map(([from, r]) => <li>
      <span class="emoji">{r}</span>
      <span class="name">{authorName(client, from)}</span>
      {from === 'self' && remove
        ? <button type="button" class="link" onClick={busyClick(async () => { await remove(); close(); })}>{t('reactions.remove')}</button>
        : null}
    </li>)}
  </ul>);
}

export const MessageItem = defineComponent({
  props: {
    chat: { type: Object as PropType<Chat>, required: true },
    m: { type: Object as PropType<Message>, required: true },
    /** Changes whenever the client's data changes, so that names and states outside `m` are redrawn. */
    rev: { type: Number, required: true },
    selected: Boolean,
    flash: Boolean,
    jumpTo: { type: Function as PropType<(id: string) => void>, required: true },
  },
  setup(props) {
    const { client } = useMain();
    const actions = useChatActions();
    const objectUrls = useObjectUrls();

    function attachment(a: AttachmentData, url: (a: AttachmentData) => ObjectUrl) {
      const card = vcardOf(a);
      if (card) {
        const name = card.name || card.addr;
        return <div class="attachment">
          <button type="button" class="vcard" title={t('contacts.chatWith', { name })} onClick={() => actions.openCard(card)}>
            <Avatar name={name} hueKey={card.addr} image={card.photo ? avatarDataUrl(card.photo) : undefined} />
            <span class="names"><strong>{name}</strong><small>{card.addr}</small></span>
          </button>
        </div>;
      }
      const kind = mediaKind(a.mime);
      const { url: src, blob } = url(a);
      const link = <a href={src} download={a.filename} rel="noopener">{`📎 ${a.filename}`}</a>;
      if (!kind) return <div class="attachment">{link}</div>;
      const register = (el: unknown) => { if (el instanceof Element) mediaFiles.set(el, { blob, name: a.filename }); };
      return <div class="attachment">
        <button type="button" class={`image ${kind}`} title={t(kind === 'image' ? 'image.open' : 'video.play')}
          aria-label={kind === 'video' ? `${t('video.play')}: ${a.filename}` : undefined}
          onClick={(ev: MouseEvent) => lightbox(ev.currentTarget as HTMLElement)}>
          {kind === 'image'
            ? <img src={src} alt={a.filename} ref={register} />
            : <video src={src} preload="metadata" muted playsinline tabindex="-1" aria-hidden="true" ref={register} />}
          {kind === 'video' ? <span class="play"><Icon d={ICONS.play} /></span> : null}
        </button>
        {link}
      </div>;
    }

    return () => {
      const { chat, m, jumpTo } = props;
      const marks = `${props.selected ? ' selected' : ''}${props.flash ? ' flash' : ''}`;
      if (m.info) {
        return m.replyTo
          ? <button type="button" class={`info linked${marks}`} data-id={m.id} onClick={() => jumpTo(m.replyTo!)}>{m.text}</button>
          : <div class={`info${marks}`} data-id={m.id}>{m.text}</div>;
      }
      const out = m.from === 'self';
      const canReact = !chat.left && !chat.isRequest && m.id.includes('@');
      const mine = m.reactions.self;
      const counts = new Map<string, number>();
      for (const r of Object.values(m.reactions)) counts.set(r, (counts.get(r) ?? 0) + 1);
      const origin = originChat(client, m);
      const parent = m.quote !== undefined && m.replyTo ? client.messages.get(chat.id)?.find(x => x.id === m.replyTo) : undefined;
      const url = objectUrls(m.attachments, a => mediaKind(a.mime) ? a.mime : 'application/octet-stream');
      const hover = actions.actions(chat, [m]).filter(a => a.icon === ICONS.react || a.icon === ICONS.reply);
      return <div class={`msg ${out ? 'out' : 'in'}${counts.size ? ' reacted' : ''}${marks}`} data-id={m.id}>
        {!out && chat.type === 'group' ? <div class="sender">{client.contactName(m.from)}</div> : null}
        {origin
          ? <button type="button" class="origin" title={t('chat.showOriginal')} onClick={() => actions.showOriginal(m)}>
            <Icon d={ICONS.forward} /><span>{client.chatTitle(origin)}</span>
          </button>
          : null}
        {m.quote !== undefined
          ? <blockquote class={parent ? 'quote linked' : 'quote'} onClick={parent ? () => jumpTo(parent.id) : undefined}>
            {parent ? <strong>{authorName(client, parent.from)}</strong> : null}
            <span>{m.quote || '…'}</span>
          </blockquote>
          : null}
        {m.attachments.map(a => attachment(a, url))}
        {m.text ? <Text text={m.text} openAddress={actions.openAddress} /> : null}
        <div class="meta">
          {m.ephemeralTimer ? <MetaMark d={ICONS.timer} label={t('mark.ephemeral')} /> : null}
          {client.savedCopy(m)
            ? <button type="button" class="mark" title={t('mark.showSaved')} aria-label={t('mark.showSaved')} onClick={() => actions.showSaved(m)}>
              <Icon d={ICONS.star} />
            </button>
            : null}
          {m.pinned ? <MetaMark d={ICONS.pin} label={t('mark.pinned')} /> : null}
          {m.edited ? `${t('chat.edited')} · ` : ''}
          {formatTime(m.timestamp)}
          {out && m.state !== 'received' ? <StateMark state={m.state} /> : null}
          {m.error ? ` ${t(`sendError.${sendErrorKind(m.error) ?? 'other'}`)}` : ''}
        </div>
        {counts.size
          ? <button type="button" class="reactions" aria-label={t('info.reactions')}
            onClick={(ev: MouseEvent) => openReactedBy(client, ev.currentTarget as HTMLElement, m,
              canReact && mine ? () => client.sendReaction(chat.id, m.id, '') : undefined)}>
            {[...counts].map(([r, n]) => <span class={r === mine ? 'reaction mine' : 'reaction'}>{n > 1 ? `${r} ${n}` : r}</span>)}
          </button>
          : null}
        <div class="actions">
          {hover.map(a => <IconButton d={a.icon} label={a.label} onClick={ev => a.run(ev.currentTarget as HTMLElement)} />)}
          <IconButton d={ICONS.more} label={t('chat.more')} onClick={ev => actions.openMenu(chat, m, ev.currentTarget as HTMLElement, undefined, ev.detail === 0)} />
        </div>
      </div>;
    };
  },
});
