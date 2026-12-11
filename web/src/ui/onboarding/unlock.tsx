import { ref } from 'vue';
import { t } from '../../i18n';
import { Store } from '../../store';
import { dialog } from '../overlays/dialog';
import { screen } from './screen';
import { formJob, passwordManagerUsername, bind, rememberField, message } from './form';
import { openStore } from './boot';
import { renderAccountSetup } from './setup';
import { connectionStepNeeded, renderConnection, setupLegend } from './connection';
import { leaveSetupUrl, setupStep } from './route';
import { StepActions } from '../components/StepActions';
import { onboarding } from './state';
import { initCore } from '../../wasm';
import { Field } from '../components/Field';
import { pageOverlays } from '../overlays/host';

export function renderUnlock(error?: string) {
  const pass = ref('');
  const remember = ref(false);
  const form = formJob(error);
  const forgot = () => {
    const blocked = ref(false);
    dialog(
      pageOverlays(),
      t('unlock.deleteTitle'),
      () => [<p>{t('unlock.deleteText')}</p>, blocked.value ? <p class="error">{t('unlock.deleteBlocked')}</p> : null],
      [
        { label: t('cancel') },
        {
          label: t('delete'),
          primary: true,
          onClick: async () => {
            await Store.destroy(() => {
              blocked.value = true;
            });
            location.reload();
          },
        },
      ],
    );
  };
  screen({ title: () => t('unlock.title') }, () => (
    <form
      class={form.busy.value ? 'busy' : ''}
      onSubmit={form.submit(async () => {
        const store = await Store.unlock(pass.value);
        if (remember.value) await store.remember();
        await openStore(store, e => renderUnlock(message(e)));
      })}
    >
      {passwordManagerUsername()}
      <Field label={t('passphrase.label')}>
        <input
          type="password"
          id="current-password"
          name="current-password"
          autocomplete="current-password"
          required
          autofocus
          {...bind(pass)}
        />
      </Field>
      {rememberField(remember)}
      {form.errorLine()}
      <button class="primary" type="submit">
        {t('unlock.button')}
      </button>
      <button type="button" class="link danger" onClick={forgot}>
        {t('unlock.forgot')}
      </button>
    </form>
  ));
}

export function renderPassphraseSetup() {
  const pass = ref('');
  const pass2 = ref('');
  const remember = ref(false);
  const form = formJob();
  const afterConnection = connectionStepNeeded();
  const back = afterConnection
    ? () => {
        if (setupStep() === 'passphrase') leaveSetupUrl();
        renderConnection();
      }
    : undefined;
  screen({ title: () => t('passphrase.title'), legend: () => setupLegend('passphrase') }, () => (
    <form
      class={form.busy.value ? 'busy' : ''}
      onSubmit={form.submit(async () => {
        if (pass.value !== pass2.value) throw new Error(t('passphrase.mismatch'));
        const store = await Store.create(pass.value);
        if (remember.value) await store.remember();
        await initCore();
        if (setupStep() === 'passphrase') leaveSetupUrl();
        renderAccountSetup(store);
      })}
    >
      <p>{t('welcome.text')}</p>
      {onboarding.transfer ? <p class="notice">{t('transfer.welcome')}</p> : null}
      {passwordManagerUsername()}
      <Field label={t('passphrase.label')} hint={t('passphrase.hint')}>
        <input
          type="password"
          id="new-password"
          name="new-password"
          autocomplete="new-password"
          minlength="10"
          required
          autofocus
          {...bind(pass)}
        />
      </Field>
      <Field label={t('passphrase.repeat')}>
        <input
          type="password"
          id="confirm-password"
          name="confirm-password"
          autocomplete="new-password"
          required
          {...bind(pass2)}
        />
      </Field>
      {rememberField(remember)}
      {form.errorLine()}
      <StepActions back={back}>
        <button class="primary" type="submit">
          {t('continue')}
        </button>
      </StepActions>
    </form>
  ));
}
