import { ref } from 'vue';
import type { DcClient } from '../../dc/client';
import { t } from '../../i18n';
import { dialog } from '../overlays/dialog';
import { QrCode } from '../components/QrCode';
import { selectAll, inputValue } from '../lib/dom';
import type { Overlays } from '../overlays/host';

export async function showInvite(ov: Overlays, client: DcClient, chatId?: string) {
  const link = await client.inviteLink(chatId);
  const copied = ref<string>();
  let timer: number | undefined;
  const flash = (text: string) => {
    copied.value = text;
    clearTimeout(timer);
    timer = window.setTimeout(() => {
      copied.value = undefined;
    }, 2500);
  };
  const dlg = dialog(
    ov,
    t(chatId ? 'invite.groupTitle' : 'invite.myTitle'),
    () => (
      <div class="invite">
        <p>{t(chatId ? 'invite.groupText' : 'invite.myText')}</p>
        <QrCode text={link} />
        <input type="text" readonly value={link} aria-label={t('invite.link')} onFocus={selectAll} />
      </div>
    ),
    [
      { label: t('close') },
      {
        label: () => copied.value ?? t('invite.copy'),
        primary: true,
        onClick: async () => {
          try {
            await navigator.clipboard.writeText(link);
            flash(t('invite.copied'));
          } catch {
            dlg.element?.querySelector('input')?.select();
            flash(t('invite.copyFailed'));
          }
          return false;
        },
      },
    ],
    { onClose: () => clearTimeout(timer) },
  );
}

export function joinDialog(ov: Overlays, client: DcClient, open: (id: string) => void) {
  const link = ref('');
  dialog(
    ov,
    t('join.title'),
    () => (
      <div>
        <p>{t('join.text')}</p>
        <textarea
          rows={3}
          placeholder="https://i.delta.chat/#…"
          spellcheck="false"
          autofocus
          value={link.value}
          onInput={(ev: Event) => {
            link.value = inputValue(ev);
          }}
        />
      </div>
    ),
    [
      { label: t('cancel') },
      { label: t('connect'), primary: true, onClick: async () => open(await client.joinInvite(link.value)) },
    ],
  );
}
