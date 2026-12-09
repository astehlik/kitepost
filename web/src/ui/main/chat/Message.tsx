import { defineComponent, nextTick, onBeforeUnmount, shallowReactive, type PropType } from 'vue';
import type { Attachment, Chat, Message } from '../../../dc/types';
import { t } from '../../../i18n';
import { whenNear } from '../../lib/dom';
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
import { busyClick, errorDialog } from '../../overlays/dialog';
import { confirmLink } from '../../dialogs/chat';
import { lightbox } from '../../overlays/lightbox';
import { mediaFiles, mediaKind, playableAudio } from '../../lib/media';
import { AudioPlayer } from '../../components/AudioPlayer';
import { useOverlays, type Overlays } from '../../overlays/host';
import { isWebxdc } from '../../../dc/webxdc';
import { WebxdcCard } from './Webxdc';
import { callText } from '../../../dc/call-text';
import { isCall } from '../../../dc/calls';
import { useCalls } from '../call/calls';

type Loaded = { url: string; blob: Blob } | null;

/** The files of a message's media, loaded from the store when they come near the visible part of the chat. */
function useMediaFiles(client: DcClient) {
  const loaded = shallowReactive(new Map<string, Loaded>());
  const watched = new WeakSet<Element>();
  let unmounted = false;
  onBeforeUnmount(() => {
    unmounted = true;
    for (const f of loaded.values()) if (f) URL.revokeObjectURL(f.url);
  });
  const load = async (a: Attachment) => {
    if (loaded.has(a.file)) return;
    const blob = await client.attachmentBlob(a);
    if (unmounted || loaded.has(a.file)) return;
    loaded.set(a.file, blob ? { blob, url: URL.createObjectURL(blob) } : null);
  };
  return {
    get: (a: Attachment) => loaded.get(a.file),
    /** A ref callback for the element that shows `a`. */
    watch: (a: Attachment) => (el: unknown) => {
      if (!(el instanceof Element) || watched.has(el)) return;
      watched.add(el);
      // Function refs run while the element is patched, possibly before it is attached to the list.
      void nextTick(() => {
        const scroller = el.closest('.messages');
        if (scroller) whenNear(el, scroller, () => void load(a));
        else void load(a);
      });
    },
    async blob(a: Attachment) {
      await load(a);
      return loaded.get(a.file)?.blob;
    },
  };
}

function download(blob: Blob | undefined, filename: string) {
  if (!blob) throw new Error(t('image.missing'));
  const url = URL.createObjectURL(blob);
  Object.assign(document.createElement('a'), { href: url, download: filename }).click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

function Text({
  ov,
  text,
  openAddress,
}: {
  ov: Overlays;
  text: string;
  openAddress: (addr: string, ev: Event) => void;
}) {
  return (
    <div class="text">
      {splitLinks(text).map(({ text, href, addr, suspicious }) =>
        !href ? (
          text
        ) : addr ? (
          <a class="link" href={href} onClick={(ev: MouseEvent) => openAddress(addr, ev)}>
            {text}
          </a>
        ) : (
          <a
            class="link"
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            onClick={
              suspicious
                ? (ev: MouseEvent) => {
                    ev.preventDefault();
                    confirmLink(ov, href);
                  }
                : undefined
            }
          >
            {text}
          </a>
        ),
      )}
    </div>
  );
}

/** Who reacted, like WhatsApp's overlay on a tap on the reactions; the own one can be removed there. */
function openReactedBy(
  ov: Overlays,
  client: DcClient,
  anchor: HTMLElement,
  m: Message,
  remove?: () => Promise<unknown>,
) {
  const entries = Object.entries(m.reactions).sort(([a], [b]) => Number(b === 'self') - Number(a === 'self'));
  const close = popover(ov, anchor, () => (
    <ul class="reacted-by" aria-label={t('info.reactions')}>
      {entries.map(([from, r]) => (
        <li>
          <span class="emoji">{r}</span>
          <span class="name">{authorName(client, from)}</span>
          {from === 'self' && remove ? (
            <button
              type="button"
              class="link"
              onClick={busyClick(ov, async () => {
                await remove();
                close();
              })}
            >
              {t('reactions.remove')}
            </button>
          ) : null}
        </li>
      ))}
    </ul>
  ));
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
    const ov = useOverlays();
    const { client } = useMain();
    const actions = useChatActions();
    const media = useMediaFiles(client);
    const calls = useCalls();

    function attachment(m: Message, a: Attachment) {
      const card = a.card;
      if (card) {
        const name = card.name || card.addr;
        return (
          <div class="attachment">
            <button
              type="button"
              class="vcard"
              title={t('contacts.chatWith', { name })}
              onClick={() => actions.openCard(card)}
            >
              <Avatar name={name} hueKey={card.addr} image={card.photo ? avatarDataUrl(card.photo) : undefined} />
              <span class="names">
                <strong>{name}</strong>
                <small>{card.addr}</small>
              </span>
            </button>
          </div>
        );
      }
      const kind = mediaKind(a.mime);
      const link = (
        <a
          href="#"
          class="file"
          download={a.filename}
          onClick={(ev: MouseEvent) => {
            ev.preventDefault();
            void media
              .blob(a)
              .then(blob => download(blob, a.filename))
              .catch(e => errorDialog(ov, e));
          }}
        >{`📎 ${a.filename}`}</a>
      );
      if (isWebxdc(a.filename)) return <WebxdcCard m={m} a={a} file={() => link} />;
      if (playableAudio(a.mime))
        return (
          <div class="attachment" ref={media.watch(a)}>
            <AudioPlayer
              src={media.get(a)?.url}
              duration={a.duration}
              label={a.voice ? t('notify.voice') : a.filename}
            />
            {a.voice ? null : link}
          </div>
        );
      if (!kind) return <div class="attachment">{link}</div>;
      const file = media.get(a);
      const sized = a.width && a.height ? { '--w': a.width, '--h': a.height } : undefined;
      const register = (el: unknown) => {
        if (!(el instanceof Element)) return;
        mediaFiles.set(el, { name: a.filename, video: kind === 'video', load: () => media.blob(a) });
        media.watch(a)(el);
      };
      const measured = (width: number, height: number) => {
        if (!a.width && width && height) void client.setMediaSize(m, a.file, width, height);
      };
      return (
        <div class="attachment">
          <button
            type="button"
            class={`media ${kind}${sized ? ' sized' : ''}${file ? '' : ' loading'}`}
            style={sized}
            title={t(kind === 'image' ? 'image.open' : 'video.play')}
            aria-label={kind === 'video' ? `${t('video.play')}: ${a.filename}` : undefined}
            ref={register}
            onClick={(ev: MouseEvent) => lightbox(ov, ev.currentTarget as HTMLElement)}
          >
            {!file ? null : kind === 'image' ? (
              <img
                src={file.url}
                alt={a.filename}
                onLoad={(ev: Event) => {
                  const i = ev.target as HTMLImageElement;
                  measured(i.naturalWidth, i.naturalHeight);
                }}
              />
            ) : (
              <video
                src={file.url}
                preload="metadata"
                muted
                playsinline
                tabindex="-1"
                aria-hidden="true"
                onLoadedmetadata={(ev: Event) => {
                  const v = ev.target as HTMLVideoElement;
                  measured(v.videoWidth, v.videoHeight);
                }}
              />
            )}
            {kind === 'video' ? (
              <span class="play">
                <Icon d={ICONS.play} />
              </span>
            ) : null}
          </button>
          {link}
        </div>
      );
    }

    return () => {
      const { chat, m, jumpTo } = props;
      const marks = `${props.selected ? ' selected' : ''}${props.flash ? ' flash' : ''}`;
      if (m.info) {
        return m.replyTo ? (
          <button type="button" class={`info linked${marks}`} data-id={m.id} onClick={() => jumpTo(m.replyTo!)}>
            {m.text}
          </button>
        ) : (
          <div class={`info${marks}`} data-id={m.id}>
            {m.text}
          </div>
        );
      }
      const out = m.from === 'self';
      const canReact = !chat.left && !chat.isRequest && m.id.includes('@');
      const mine = m.reactions.self;
      const counts = new Map<string, number>();
      for (const r of Object.values(m.reactions)) counts.set(r, (counts.get(r) ?? 0) + 1);
      const origin = originChat(client, m);
      const parent =
        m.quote !== undefined && m.replyTo ? client.messages.get(chat.id)?.find(x => x.id === m.replyTo) : undefined;
      const hover = actions.actions(chat, [m]).filter(a => a.icon === ICONS.react || a.icon === ICONS.reply);
      return (
        <div class={`msg ${out ? 'out' : 'in'}${counts.size ? ' reacted' : ''}${marks}`} data-id={m.id}>
          {!out && chat.type === 'group' ? <div class="sender">{client.contactName(m.from)}</div> : null}
          {origin ? (
            <button type="button" class="origin" title={t('chat.showOriginal')} onClick={() => actions.showOriginal(m)}>
              <Icon d={ICONS.forward} />
              <span>{client.chatTitle(origin)}</span>
            </button>
          ) : null}
          {m.quote !== undefined ? (
            <blockquote
              class={parent ? 'quote linked' : 'quote'}
              onClick={parent ? () => jumpTo(parent.id) : undefined}
            >
              {parent ? <strong>{authorName(client, parent.from)}</strong> : null}
              <span>{m.quote || '…'}</span>
            </blockquote>
          ) : null}
          {m.attachments.map(a => attachment(m, a))}
          {isCall(m) ? (
            <button
              type="button"
              class="call-entry"
              title={t(m.call.video ? 'call.video' : 'call.audio')}
              disabled={chat.isRequest || (!!calls.state.call && calls.state.call.phase !== 'ended')}
              onClick={() => void calls.start(chat.id, m.call.video)}
            >
              <Icon d={m.call.video ? ICONS.video : ICONS.phone} />
              <span>{callText(m)}</span>
            </button>
          ) : null}
          {m.text ? <Text ov={ov} text={m.text} openAddress={actions.openAddress} /> : null}
          <div class="meta">
            {m.ephemeralTimer ? <MetaMark d={ICONS.timer} label={t('mark.ephemeral')} /> : null}
            {client.savedCopy(m) ? (
              <button
                type="button"
                class="mark"
                title={t('mark.showSaved')}
                aria-label={t('mark.showSaved')}
                onClick={() => actions.showSaved(m)}
              >
                <Icon d={ICONS.star} />
              </button>
            ) : null}
            {m.pinned ? <MetaMark d={ICONS.pin} label={t('mark.pinned')} /> : null}
            {m.edited ? `${t('chat.edited')} · ` : ''}
            {formatTime(m.timestamp)}
            {out && m.state !== 'received' ? <StateMark state={m.state} /> : null}
            {m.error ? ` ${t(`sendError.${sendErrorKind(m.error) ?? 'other'}`)}` : ''}
          </div>
          {counts.size ? (
            <button
              type="button"
              class="reactions"
              aria-label={t('info.reactions')}
              onClick={(ev: MouseEvent) =>
                openReactedBy(
                  ov,
                  client,
                  ev.currentTarget as HTMLElement,
                  m,
                  canReact && mine ? () => client.sendReaction(chat.id, m.id, '') : undefined,
                )
              }
            >
              {[...counts].map(([r, n]) => (
                <span class={r === mine ? 'reaction mine' : 'reaction'}>{n > 1 ? `${r} ${n}` : r}</span>
              ))}
            </button>
          ) : null}
          <div class="actions">
            {hover.map(a => (
              <IconButton d={a.icon} label={a.label} onClick={ev => a.run(ev.currentTarget as HTMLElement)} />
            ))}
            <IconButton
              d={ICONS.more}
              label={t('chat.more')}
              onClick={ev => actions.openMenu(chat, m, ev.currentTarget as HTMLElement, undefined, ev.detail === 0)}
            />
          </div>
        </div>
      );
    };
  },
});
