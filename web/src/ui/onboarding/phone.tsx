import { DcClient } from '../../dc/client';
import { t } from '../../i18n';
import { startMain } from '../main/MainView';
import { exportDialog } from '../dialogs/devices';
import { PhoneWizard } from '../dialogs/phone';
import { screen } from './screen';
import { pageOverlays } from '../overlays/host';
import { StepActions } from '../components/StepActions';

/** After setup: asks how the phone fits in, or lets the user skip it. */
export function renderPhoneSetup(client: DcClient, canHandoff: boolean) {
  const next = () => (client.config.secured ? startMain(client) : renderBackupReminder(client));
  screen({ title: () => t('phone.title'), focus: '.way-option' }, () => [
    <PhoneWizard client={client} canHandoff={canHandoff} finish={next} connected={() => startMain(client)} />,
  ]);
}

/** Offered after setup without a phone: the profile only lives in this browser. */
function renderBackupReminder(client: DcClient) {
  screen({ title: () => t('backup.title') }, () => [
    <p>{t('backup.text')}</p>,
    <StepActions skip={{ label: t('backup.later'), onClick: () => startMain(client) }}>
      <button
        type="button"
        class="primary"
        onClick={() => exportDialog(pageOverlays(), client, () => startMain(client))}
      >
        {t('profile.export')}
      </button>
    </StepActions>,
  ]);
}
