import { DcClient } from '../../dc/client';
import { t } from '../../i18n';
import { startMain } from '../main/MainView';
import { exportDialog, PhoneSetup } from '../dialogs/devices';
import { busyClick } from '../overlays/dialog';
import { screen } from './screen';
import { QrCode } from '../components/QrCode';
import { pageOverlays } from '../overlays/host';

export async function renderConnectPhone(client: DcClient) {
  const link = await client.inviteLink();
  const done = () => {
    client.removeEventListener('change', onChange);
    startMain(client);
  };
  // The handshake runs over IMAP, so the client must already be online while the code is shown.
  const onChange = (ev: Event) => { if ((ev as CustomEvent<string>).detail === 'chats' && client.chats.size) done(); };
  client.addEventListener('change', onChange);
  client.start();
  screen({ title: () => t('connect.title') }, () => [
    <p>{t('connect.text')}</p>,
    <QrCode text={link} />,
    <input type="text" readonly value={link} aria-label={t('invite.link')} onFocus={(ev: FocusEvent) => (ev.target as HTMLInputElement).select()} />,
    <p><small>{t('connect.noApp')}</small></p>,
    <button class="primary" onClick={done}>{t('continue')}</button>,
  ]);
}

export function renderPhoneSetup(client: DcClient) {
  screen({ title: () => t('phone.title') }, () => [
    <PhoneSetup client={client} />,
    <button class="primary" onClick={() => client.config.secured ? startMain(client) : renderBackupReminder(client)}>{t('continue')}</button>,
    <p><button type="button" class="link" onClick={busyClick(pageOverlays(), () => renderConnectPhone(client))}>{t('phone.otherProfile')}</button></p>,
  ]);
}

/** Offered after setup without a phone: the profile only lives in this browser. */
function renderBackupReminder(client: DcClient) {
  screen({ title: () => t('backup.title') }, () => [
    <p>{t('backup.text')}</p>,
    <button class="primary" onClick={() => exportDialog(pageOverlays(), client, () => startMain(client))}>{t('profile.export')}</button>,
    <p><button type="button" class="link" onClick={() => startMain(client)}>{t('backup.later')}</button></p>,
  ]);
}
