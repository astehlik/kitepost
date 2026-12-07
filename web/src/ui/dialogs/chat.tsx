import type { DcClient } from '../../dc/client';
import type { Chat } from '../../dc/types';
import { t } from '../../i18n';
import { dialog, textDialog } from '../overlays/dialog';
import { formatDuration } from '../../dc/client';
import type { Overlays } from '../overlays/host';

/** Shows where a link that can imitate another address really leads, like Delta Chat Desktop. */
export function confirmLink(ov: Overlays, href: string) {
  dialog(
    ov,
    t('link.title'),
    () => [<p>{t('link.suspicious', { host: new URL(href).hostname })}</p>, <code class="link-target">{href}</code>],
    [
      { label: t('cancel') },
      {
        label: t('link.open'),
        primary: true,
        onClick: () => {
          window.open(href, '_blank', 'noopener,noreferrer');
        },
      },
    ],
  );
}

/** Like Delta Chat's ephemeral timer dialog; the choices of Delta Chat Desktop. */
export function timerDialog(ov: Overlays, client: DcClient, chat: Chat) {
  const current = chat.ephemeralTimer ?? 0;
  const choices = [0, 300, 1800, 3600, 86_400, 604_800, 3_024_000, 31_536_000];
  if (!choices.includes(current)) choices.push(current);
  let chosen = current;
  dialog(
    ov,
    t('timer.title'),
    () => (
      <div>
        <p>{t('timer.text')}</p>
        <select
          aria-label={t('timer.title')}
          onChange={(ev: Event) => {
            chosen = Number((ev.target as HTMLSelectElement).value);
          }}
        >
          {choices
            .sort((a, b) => a - b)
            .map(s => (
              <option value={String(s)} selected={s === current}>
                {s ? formatDuration(s) : t('timer.off')}
              </option>
            ))}
        </select>
      </div>
    ),
    [
      { label: t('cancel') },
      { label: t('save'), primary: true, onClick: () => client.setEphemeralTimer(chat.id, chosen) },
    ],
  );
}

/** What "Saved messages" are, like Delta Chat's explanation. */
export function savedInfo(ov: Overlays) {
  textDialog(ov, t('chat.saved'), [t('saved.notes'), t('saved.copies'), t('saved.sync')], [{ label: t('close') }]);
}
