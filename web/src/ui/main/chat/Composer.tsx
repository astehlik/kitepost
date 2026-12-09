import { defineComponent, onBeforeUnmount, onMounted, ref, shallowRef } from 'vue';
import type { Message } from '../../../dc/types';
import { t } from '../../../i18n';
import type { AttachmentData } from '../../../wasm';
import { blobToBase64 } from '../../lib/encoding';
import { insertAtCursor } from '../../lib/dom';
import { popover } from '../../overlays/popover';
import { textDialog, errorDialog } from '../../overlays/dialog';
import { EmojiPicker } from '../../components/EmojiPicker';
import { EmojiSuggest } from '../../components/EmojiSuggest';
import { pastedFiles, pasteIncomplete } from '../../lib/paste';
import { useMain } from '../state';
import { authorName } from '../../lib/chat';
import { canEdit } from '../../../dc/client';
import { useOverlays } from '../../overlays/host';
import { showMenu, type MenuItem } from '../../overlays/menu';
import { ICONS } from '../../icons';
import webxdcApps from 'virtual:webxdc-apps';
import { appTitle, startApp } from './Webxdc';
import { Icon } from '../../components/Icon';
import { formatDuration } from '../../components/AudioPlayer';
import { canRecord, record, type Recording } from '../../lib/recorder';

const MAX_UPLOAD = 10 * 1024 * 1024;

export interface ComposerApi {
  reply(m: Message): void;
  edit(m: Message): void;
  attach(files: File[]): Promise<void>;
}

export const Composer = defineComponent({
  props: {
    chatId: { type: String, required: true },
    left: Boolean,
  },
  setup(props, { expose }) {
    const ov = useOverlays();
    const { client } = useMain();
    const input = ref<HTMLTextAreaElement>();
    const file = ref<HTMLInputElement>();
    const attachments = shallowRef<AttachmentData[]>([]);
    /** What the next message replies to or which message it edits. */
    const context = shallowRef<{ kind: 'reply' | 'edit'; m: Message }>();
    /** The input has text; without it and without files the send button records a voice message, like Android. */
    const typed = ref(false);
    const setText = (text: string) => {
      input.value!.value = text;
      typed.value = !!text.trim();
    };
    const recording = shallowRef<Recording>();
    const elapsed = ref(0);
    let ticker: ReturnType<typeof setInterval> | undefined;

    async function startRecording() {
      if (context.value?.kind === 'edit') setContext();
      try {
        const r = await record();
        recording.value = r;
        elapsed.value = 0;
        ticker = setInterval(() => (elapsed.value = (performance.now() - r.startedAt) / 1000), 250);
      } catch (e) {
        errorDialog(ov, e);
      }
    }

    function endRecording() {
      const r = recording.value;
      clearInterval(ticker);
      recording.value = undefined;
      return r;
    }

    async function sendRecording() {
      const r = endRecording()!;
      const quoted = context.value?.m;
      const before = client.messages.get(props.chatId)?.length ?? 0;
      try {
        const voice = await r.stop();
        if (voice.data_b64.length * 0.75 > MAX_UPLOAD)
          return void textDialog(ov, t('chat.tooLargeTitle'), t('chat.tooLargeText'), [
            { label: t('ok'), primary: true },
          ]);
        setContext();
        await client.sendText(props.chatId, '', voice, quoted);
      } catch (e) {
        if ((client.messages.get(props.chatId)?.length ?? 0) > before) return console.warn(e);
        errorDialog(ov, e);
      }
    }

    onBeforeUnmount(() => endRecording()?.cancel());

    function setContext(kind?: 'reply' | 'edit', m?: Message) {
      const box = input.value!;
      if (context.value?.kind === 'edit' && kind !== 'edit') setText('');
      context.value = kind && m ? { kind, m } : undefined;
      if (!kind || !m) return;
      if (kind === 'edit') {
        attachments.value = [];
        setText(m.text);
      }
      box.focus();
    }

    async function sendEdit(m: Message, text: string) {
      setContext();
      try {
        await client.sendEdit(props.chatId, m.id, text);
      } catch (e) {
        setContext('edit', m);
        setText(text);
        errorDialog(ov, e);
      }
    }

    async function send() {
      if (recording.value) return sendRecording();
      const box = input.value!;
      const text = box.value.trim();
      const editing = context.value?.kind === 'edit' ? context.value.m : undefined;
      if (editing) return text ? sendEdit(editing, text) : undefined;
      if (!text && !attachments.value.length) return;
      const atts = attachments.value;
      const quoted = context.value?.m;
      const before = client.messages.get(props.chatId)?.length ?? 0;
      setText('');
      attachments.value = [];
      setContext();
      try {
        // Delta Chat shows one file per message; the text and the reply go with the first.
        await client.sendText(props.chatId, text, atts[0], quoted);
        for (const a of atts.slice(1)) await client.sendText(props.chatId, '', a);
      } catch (e) {
        // A message that was created shows its error itself.
        if ((client.messages.get(props.chatId)?.length ?? 0) > before) return console.warn(e);
        if (input.value && !input.value.value) setText(text);
        if (quoted && context.value?.kind !== 'reply') setContext('reply', quoted);
        errorDialog(ov, e);
      }
    }

    async function attach(files: File[]) {
      if (context.value?.kind === 'edit') setContext();
      if (files.some(f => f.size > MAX_UPLOAD))
        void textDialog(ov, t('chat.tooLargeTitle'), t('chat.tooLargeText'), [{ label: t('ok'), primary: true }]);
      const added: AttachmentData[] = [];
      for (const f of files.filter(f => f.size <= MAX_UPLOAD)) {
        added.push({
          filename: f.name.replace(/[\\/\p{Cc}]/gu, '_') || 'file',
          mime: f.type || 'application/octet-stream',
          data_b64: await blobToBase64(f),
        });
      }
      attachments.value = [...attachments.value, ...added];
      input.value?.focus();
    }

    function onPaste(ev: ClipboardEvent) {
      const data = ev.clipboardData;
      if (!data) return;
      const args: [File[], string, string] = [
        [...data.files],
        data.getData('text/plain'),
        data.getData('text/uri-list'),
      ];
      const files = pastedFiles(...args);
      if (!files) return;
      ev.preventDefault();
      void attach(files);
      const missing = pasteIncomplete(...args);
      if (missing)
        textDialog(ov, t('chat.pasteIncompleteTitle'), t('chat.pasteIncompleteText', missing), [
          { label: t('ok'), primary: true },
        ]);
    }

    function onKeydown(ev: KeyboardEvent) {
      const box = input.value!;
      if (ev.key === 'Enter' && !ev.shiftKey) {
        ev.preventDefault();
        void send();
      } else if (ev.key === 'Escape' && context.value) {
        ev.preventDefault();
        setContext();
      } else if (ev.key === 'ArrowUp' && !box.value && context.value?.kind !== 'edit') {
        const chat = client.chats.get(props.chatId);
        const last = [...(client.messages.get(props.chatId) ?? [])].reverse().find(m => m.from === 'self' && !m.info);
        if (chat && last && canEdit(chat, last)) {
          ev.preventDefault();
          setContext('edit', last);
        }
      }
    }

    function pickEmoji(ev: MouseEvent) {
      const close = popover(ov, ev.currentTarget as HTMLElement, () => (
        <EmojiPicker
          onPick={emoji => {
            close();
            insertAtCursor(input.value!, emoji);
          }}
        />
      ));
    }

    function onFiles() {
      const files = [...(file.value!.files ?? [])];
      file.value!.value = '';
      void attach(files);
    }

    onMounted(() => {
      // After EmojiSuggest's handler, which mounts first, so that Enter picks a suggestion instead of sending.
      input.value!.addEventListener('keydown', onKeydown);
    });
    expose({
      reply: (m: Message) => setContext('reply', m),
      edit: (m: Message) => setContext('edit', m),
      attach,
    } satisfies ComposerApi);

    return () => {
      const { left } = props;
      const c = context.value;
      const rec = recording.value;
      const cancel = t(c?.kind === 'edit' ? 'chat.editCancel' : 'chat.replyCancel');
      return (
        <footer class="composer">
          <button
            class="icon"
            type="button"
            title={t('chat.emoji')}
            aria-label={t('chat.emoji')}
            disabled={left || !!rec}
            onClick={pickEmoji}
          >
            😊
          </button>
          <div class="grow">
            <div class="reply" hidden={!c}>
              {c
                ? [
                    <div>
                      <strong>{c.kind === 'edit' ? t('chat.editing') : authorName(client, c.m.from)}</strong>
                      <span>{c.m.text || c.m.attachments[0]?.filename || ''}</span>
                    </div>,
                    <button
                      type="button"
                      class="icon"
                      title={cancel}
                      aria-label={cancel}
                      onClick={() => {
                        setContext();
                        input.value!.focus();
                      }}
                    >
                      ✕
                    </button>,
                  ]
                : null}
            </div>
            <div class="chips">
              {attachments.value.map(a => (
                <button
                  type="button"
                  class="chip"
                  title={t('chat.removeFile')}
                  onClick={() => {
                    attachments.value = attachments.value.filter(x => x !== a);
                    input.value!.focus();
                  }}
                >{`📎 ${a.filename} ✕`}</button>
              ))}
            </div>
            {rec ? (
              <div class="recording" role="status">
                <span class="dot" aria-hidden="true" />
                <span>{`${t('voice.recording')} ${formatDuration(elapsed.value)}`}</span>
                <button
                  type="button"
                  class="icon"
                  title={t('voice.discard')}
                  aria-label={t('voice.discard')}
                  onClick={() => {
                    endRecording()?.cancel();
                    input.value!.focus();
                  }}
                >
                  ✕
                </button>
              </div>
            ) : null}
            <textarea
              ref={input}
              hidden={!!rec}
              onInput={(ev: Event) => (typed.value = !!(ev.target as HTMLTextAreaElement).value.trim())}
              rows={1}
              placeholder={left ? t('chat.notMember') : t('chat.message')}
              disabled={left}
              onPaste={onPaste}
            />
            <EmojiSuggest input={() => input.value!} />
          </div>
          <button
            class="icon"
            title={t('chat.attach')}
            aria-label={t('chat.attach')}
            disabled={left || !!rec}
            onClick={(ev: MouseEvent) =>
              showMenu(
                ov,
                ev.currentTarget as HTMLElement,
                [
                  [t('attach.file'), ICONS.file, () => file.value!.click()],
                  ...webxdcApps.map((app): MenuItem => [
                    appTitle(app),
                    ICONS.poll,
                    () => void startApp(client, props.chatId, app).catch(e => errorDialog(ov, e)),
                  ]),
                ],
                { focus: ev.detail === 0 },
              )
            }
          >
            📎
          </button>
          <input type="file" multiple hidden ref={file} onChange={onFiles} />
          {canRecord() && !rec && !typed.value && !attachments.value.length && c?.kind !== 'edit' ? (
            <button
              class="primary record"
              type="button"
              title={t('voice.record')}
              aria-label={t('voice.record')}
              disabled={left}
              onClick={() => void startRecording()}
            >
              <Icon d={ICONS.mic} />
            </button>
          ) : (
            <button class="primary" disabled={left} onClick={() => void send()}>
              {t('chat.send')}
            </button>
          )}
        </footer>
      );
    };
  },
});
