import { ref } from 'vue';
import { t } from '../../i18n';
import { Store } from '../../store';
import { textDialog } from '../overlays/dialog';
import { screen } from './screen';
import { field } from '../components/form';
import { formJob, passwordManagerUsername, bind, rememberField } from './form';
import { openStore } from './boot';
import { renderAccountSetup } from './setup';
import { onboarding } from './state';

export function renderUnlock() {
  const pass = ref('');
  const remember = ref(false);
  const form = formJob();
  const forgot = () => textDialog(t('unlock.deleteTitle'), t('unlock.deleteText'), [
    { label: t('cancel') },
    { label: t('delete'), primary: true, onClick: async () => { await Store.destroy(); location.reload(); } },
  ]);
  screen({ title: () => t('unlock.title') }, () => <form class={form.busy.value ? 'busy' : ''} onSubmit={form.submit(async () => {
    const store = await Store.unlock(pass.value);
    if (remember.value) await store.remember();
    await openStore(store);
  })}>
    {passwordManagerUsername()}
    {field(t('passphrase.label'), <input type="password" id="current-password" name="current-password" autocomplete="current-password"
      required autofocus {...bind(pass)} />)}
    {rememberField(remember)}
    {form.errorLine()}
    <button class="primary" type="submit">{t('unlock.button')}</button>
    <button type="button" class="link danger" onClick={forgot}>{t('unlock.forgot')}</button>
  </form>);
}

export function renderPassphraseSetup() {
  const pass = ref('');
  const pass2 = ref('');
  const remember = ref(false);
  const form = formJob();
  screen({ title: () => t('welcome.title') }, () => <form class={form.busy.value ? 'busy' : ''} onSubmit={form.submit(async () => {
    if (pass.value !== pass2.value) throw new Error(t('passphrase.mismatch'));
    const store = await Store.create(pass.value);
    if (remember.value) await store.remember();
    renderAccountSetup(store);
  })}>
    <p>{t('welcome.text')}</p>
    {onboarding.transfer ? <p class="notice">{t('transfer.welcome')}</p> : null}
    {passwordManagerUsername()}
    {field(t('passphrase.label'), <input type="password" id="new-password" name="new-password" autocomplete="new-password"
      minlength="10" required autofocus {...bind(pass)} />, t('passphrase.hint'))}
    {field(t('passphrase.repeat'), <input type="password" id="confirm-password" name="confirm-password" autocomplete="new-password"
      required {...bind(pass2)} />)}
    {rememberField(remember)}
    {form.errorLine()}
    <button class="primary" type="submit">{t('continue')}</button>
  </form>);
}
