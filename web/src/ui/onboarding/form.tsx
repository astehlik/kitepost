import { ref, type Ref } from 'vue';
import { t } from '../../i18n';
import { whileBusy, inputValue } from '../lib/dom';

export const bind = (r: Ref<string>) => ({
  value: r.value,
  onInput: (ev: Event) => {
    r.value = inputValue(ev);
  },
});

export const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Runs a form's job while its submit button is busy and shows what went wrong. */
export function formJob(initialError?: string) {
  const busy = ref(false);
  const error = ref(initialError);
  const submit = (job: () => Promise<unknown>) => async (ev: Event) => {
    ev.preventDefault();
    const button = (ev.currentTarget as HTMLFormElement).querySelector<HTMLButtonElement>('button[type=submit]')!;
    error.value = undefined;
    busy.value = true;
    await whileBusy(button, job).catch(e => {
      error.value = message(e);
    });
    busy.value = false;
  };
  const errorLine = () => (
    <p class="error" hidden={!error.value}>
      {error.value}
    </p>
  );
  return { busy, error, submit, errorLine };
}

/**
 * Password managers file a passphrase under a username. Without a username field, KeePassXC
 * misreads the first of two passphrase fields, so both forms get the same fixed one.
 */
export const passwordManagerUsername = () => (
  <input
    type="text"
    name="username"
    autocomplete="username"
    value="Postmännche"
    readonly
    tabindex="-1"
    aria-hidden="true"
    class="visually-hidden"
  />
);

export const rememberField = (on: Ref<boolean>) => (
  <div class="remember">
    <label class="check">
      <input
        type="checkbox"
        checked={on.value}
        onChange={(ev: Event) => {
          on.value = (ev.target as HTMLInputElement).checked;
        }}
      />
      {t('remember.label')}
    </label>
    <small class="hint">{t('remember.hint')}</small>
  </div>
);
