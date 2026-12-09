import { inject, provide, type InjectionKey, type VNodeChild } from 'vue';
import { canDeleteForAll, canEdit, canResend, pinnable, savable } from '../../../dc/client';
import { byChatOrder, type Chat, type Message } from '../../../dc/types';
import type { VcardContact } from '../../../dc/vcard';
import { t } from '../../../i18n';
import { ICONS } from '../../icons';
import { authorName, originChat } from '../../lib/chat';
import { whileBusy } from '../../lib/dom';
import { formatDateTime } from '../../lib/format';
import { dialog, errorDialog, textDialog } from '../../overlays/dialog';
import { showMenu, type MenuItem } from '../../overlays/menu';
import { openReactions } from '../../overlays/reactions';
import type { Main } from '../state';
import { useOverlays } from '../../overlays/host';

export type MsgAction = { label: string; icon: string; run: (anchor: HTMLElement) => unknown };

/** What the message actions change in the chat pane. */
export interface PaneControls {
  clearSelection(): void;
  toggleSelected(id: string): void;
  reply(m: Message): void;
  edit(m: Message): void;
}

/** The message actions and links of one chat pane, for its messages. */
export function chatActions(main: Main, pane: PaneControls) {
  const ov = useOverlays();
  const { client } = main;

  function deleteDialog(chat: Chat, msgs: Message[]) {
    const remove = (forAll: boolean) => async () => {
      await client.deleteMessages(
        chat.id,
        msgs.map(m => m.id),
        forAll,
      );
      pane.clearSelection();
    };
    const self = chat.type === 'self';
    const forAll = canDeleteForAll(chat, msgs);
    const title = msgs.length > 1 ? t('chat.deleteMessagesTitle', { n: msgs.length }) : t('chat.deleteMessageTitle');
    textDialog(
      ov,
      title,
      t(self ? 'chat.deleteMessageTextSelf' : forAll ? 'chat.deleteMessageTextOwn' : 'chat.deleteMessageText'),
      [
        { label: t('cancel') },
        { label: t(self ? 'chat.delete' : 'chat.deleteForMe'), primary: !forAll, onClick: remove(false) },
        ...(forAll ? [{ label: t('chat.deleteForAll'), primary: true, onClick: remove(true) }] : []),
      ],
    );
  }

  /** Like core's MsgId::get_info(), as far as Postmännche keeps the data. */
  function infoDialog(m: Message) {
    const rows: [string, VNodeChild][] = [
      [t('info.sent'), `${formatDateTime(m.timestamp)} · ${authorName(client, m.from)}`],
    ];
    if (m.from !== 'self' && m.addedAt) rows.push([t('info.received'), formatDateTime(m.addedAt)]);
    const readBy = Object.entries(m.readBy ?? {});
    if (readBy.length)
      rows.push([
        t('info.readBy'),
        <ul>
          {readBy.map(([fp, ts]) => (
            <li>{`${client.contactName(fp)} · ${formatDateTime(ts)}`}</li>
          ))}
        </ul>,
      ]);
    rows.push([t('info.state'), t(`state.${m.state}`) + (m.edited ? ` · ${t('chat.edited')}` : '')]);
    rows.push([t('info.encryption'), t('info.e2ee')]);
    const reactions = Object.entries(m.reactions);
    if (reactions.length)
      rows.push([
        t('info.reactions'),
        <ul>
          {reactions.map(([from, r]) => (
            <li>{`${r} ${authorName(client, from)}`}</li>
          ))}
        </ul>,
      ]);
    for (const a of m.attachments) {
      rows.push([t('info.attachment'), `${a.filename} · ${a.mime} · ${Math.ceil(a.size / 1024)} KB`]);
    }
    if (m.error) rows.push([t('info.error'), m.error]);
    if (m.id.includes('@')) rows.push([t('info.messageId'), <span class="message-id">{m.id}</span>]);
    dialog(
      ov,
      t('chat.messageInfo'),
      () => <dl class="info-list">{rows.map(([k, v]) => [<dt>{k}</dt>, <dd>{v}</dd>])}</dl>,
      [{ label: t('close') }],
    );
  }

  function showOriginal(m: Message) {
    const orig = client.originalOf(m);
    if (orig) main.open(orig.chatId, orig.id);
  }

  function showSaved(m: Message) {
    const copy = client.savedCopy(m);
    if (copy) main.open(copy.chatId, copy.id);
  }

  /** Android's message actions: all for one message, those that make sense for several. */
  function actions(chat: Chat, msgs: Message[]): MsgAction[] {
    const one = msgs.length === 1 ? msgs[0] : undefined;
    const canReact = one && !one.info && !chat.left && !chat.isRequest && one.id.includes('@');
    const done =
      <T,>(f: () => T) =>
      () => {
        pane.clearSelection();
        return f();
      };
    const text = copyText(msgs);
    const list: (MsgAction | false | undefined)[] = [
      canReact && {
        label: t('chat.react'),
        icon: ICONS.react,
        run: anchor =>
          openReactions(ov, anchor, e => {
            pane.clearSelection();
            // One reaction per person: choosing the own one again removes it.
            const send = () => client.sendReaction(chat.id, one.id, e === one.reactions.self ? '' : e);
            void (anchor instanceof HTMLButtonElement ? whileBusy(anchor, send) : send()).catch(e =>
              errorDialog(ov, e),
            );
          }),
      },
      canReact && { label: t('chat.reply'), icon: ICONS.reply, run: done(() => pane.reply(one)) },
      one && canEdit(chat, one) && { label: t('chat.edit'), icon: ICONS.edit, run: done(() => pane.edit(one)) },
      canResend(chat, msgs) && {
        label: t('chat.resend'),
        icon: ICONS.resend,
        run: done(() =>
          client
            .resend(
              chat.id,
              [...msgs].sort(byChatOrder).map(m => m.id),
            )
            .catch(e => errorDialog(ov, e)),
        ),
      },
      one && { label: t('chat.messageInfo'), icon: ICONS.info, run: done(() => infoDialog(one)) },
      one &&
        originChat(client, one) && {
          label: t('chat.showOriginal'),
          icon: ICONS.forward,
          run: done(() => showOriginal(one)),
        },
      one &&
        pinnable(one) &&
        !chat.left &&
        !chat.isRequest && {
          label: t(one.pinned ? 'chat.unpin' : 'chat.pin'),
          icon: ICONS.pin,
          run: done(() => client.setPinned(chat.id, one.id, !one.pinned).catch(e => errorDialog(ov, e))),
        },
      one && savable(one) && saveAction(one),
      !!text && {
        label: t('chat.copy'),
        icon: ICONS.copy,
        run: done(() => navigator.clipboard.writeText(text).catch(e => errorDialog(ov, e))),
      },
      { label: t('chat.deleteMessage'), icon: ICONS.trash, run: () => deleteDialog(chat, msgs) },
    ];
    return list.filter((a): a is MsgAction => !!a);
  }

  function saveAction(m: Message): MsgAction {
    const copy = client.savedCopy(m);
    const run = () => {
      pane.clearSelection();
      const job = copy ? client.deleteMessages(copy.chatId, [copy.id], false) : client.saveToSelf(m.chatId, m.id);
      return job.catch(e => errorDialog(ov, e));
    };
    return { label: t(copy ? 'chat.unsave' : 'chat.save'), icon: ICONS.star, run };
  }

  /** Like Android's handleCopyMessage(): several messages get the sender's name whenever it changes. */
  function copyText(msgs: Message[]): string {
    if (msgs.length === 1) return msgs[0].text;
    let last: string | undefined;
    const parts: string[] = [];
    for (const m of msgs) {
      const body = m.text || m.attachments.map(a => a.filename).join(', ');
      if (!body) continue;
      parts.push(m.from === last ? body : `${client.contactName(m.from)}:\n${body}`);
      last = m.from;
    }
    return parts.join('\n\n');
  }

  function openMenu(chat: Chat, m: Message, anchor: HTMLElement, at?: DOMRect, byKeyboard = false) {
    showMenu(
      ov,
      anchor,
      [
        ...actions(chat, [m]).map((a): MenuItem => [a.label, a.icon, () => a.run(anchor)]),
        [t('chat.select'), ICONS.select, () => pane.toggleSelected(m.id)],
      ],
      { at, focus: byKeyboard },
    );
  }

  function openCard(card: VcardContact) {
    const name = card.name || card.addr;
    textDialog(ov, name, t('contacts.chatWith', { name }), [
      { label: t('cancel') },
      {
        label: t('ok'),
        primary: true,
        onClick: async () => {
          const fp = await client.importVcardContact(card);
          if (!fp) return;
          if (client.contacts.get(fp)?.blocked) main.showContact(fp);
          else main.open(await client.chatWith(fp));
        },
      },
    ]);
  }

  /** A known contact's address offers a chat, others open the mail program. */
  function openAddress(addr: string, ev: Event) {
    const lower = addr.toLowerCase();
    const c = [...client.contacts.values()].find(
      c => c.publicKey && c.addr === lower && c.fingerprint !== client.config.fingerprint,
    );
    if (!c) return;
    ev.preventDefault();
    const name = client.contactName(c.fingerprint);
    textDialog(ov, name, t('contacts.chatWith', { name }), [
      { label: t('cancel') },
      {
        label: t('ok'),
        primary: true,
        onClick: async () =>
          c.blocked ? main.showContact(c.fingerprint) : main.open(await client.chatWith(c.fingerprint)),
      },
    ]);
  }

  return { actions, openMenu, showOriginal, showSaved, openCard, openAddress };
}

export type ChatActions = ReturnType<typeof chatActions>;

const ACTIONS: InjectionKey<ChatActions> = Symbol('chat actions');
export const provideChatActions = (a: ChatActions) => provide(ACTIONS, a);
export const useChatActions = () => inject(ACTIONS)!;
