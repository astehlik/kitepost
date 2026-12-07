import { reactive, ref } from 'vue';
import { NoRelayReachable, onFirstWorkingRelay, RELAY_CANDIDATES } from '../../dc/autorelay';
import type { DcClient } from '../../dc/client';
import { t } from '../../i18n';
import { ImapClient } from '../../net/imap';
import { DEFAULT_RELAY } from '../lib/config';
import { dialog } from '../overlays/dialog';
import { randomAlnum } from '../lib/encoding';
import { inputValue } from '../lib/dom';
import { Field } from '../components/Field';
import type { Overlays } from '../overlays/host';

/** A new random address on the first candidate relay that answers through the bridge. */
export function createOnAnyRelay<T>(bridgeUrl: string, hosts: readonly string[], use: (host: string) => Promise<T>) {
  const probe = async (host: string) => {
    (await ImapClient.connect(bridgeUrl, host, 993, 10_000)).close();
  };
  return onFirstWorkingRelay(hosts, probe, use).catch(e => {
    throw e instanceof NoRelayReachable ? new Error(t('setup.noRelay')) : e;
  });
}

/** Like Delta Chat's "Edit relay", for the password only. */
export function editRelayDialog(ov: Overlays, client: DcClient, addr: string) {
  const password = ref('');
  const first = addr === client.config.addr;
  dialog(
    ov,
    t('relays.editTitle', { addr }),
    () => (
      <div>
        <p>{t('relays.editText')}</p>
        <Field label={t('setup.password')}>
          <input
            type="password"
            autocomplete="new-password"
            autofocus
            value={password.value}
            onInput={(ev: Event) => {
              password.value = inputValue(ev);
            }}
          />
        </Field>
        {first ? <p class="hint">{t('relays.editFirst')}</p> : null}
      </div>
    ),
    [
      { label: t('cancel') },
      { label: t('save'), primary: true, onClick: () => client.changeRelayPassword(addr, password.value) },
    ],
  );
}

/** Like the setup: a new random address on a chatmail relay, or the login of an existing address. */
export function addRelayDialog(ov: Overlays, client: DcClient) {
  const form = reactive({ relay: '', existing: false, addr: '', password: '' });
  const bind = (key: 'relay' | 'addr' | 'password') => ({
    value: form[key],
    onInput: (ev: Event) => {
      form[key] = inputValue(ev);
    },
  });
  dialog(
    ov,
    t('relays.add'),
    () => (
      <div>
        <p>{t('relays.addText')}</p>
        <label class="field" hidden={form.existing}>
          <span>{t('setup.relay')}</span>
          <input
            type="text"
            spellcheck="false"
            placeholder={DEFAULT_RELAY || t('setup.relayAutoPlaceholder')}
            autofocus
            {...bind('relay')}
          />
          <small>{DEFAULT_RELAY ? t('setup.relayHint') : t('setup.relayHintAuto')}</small>
        </label>
        <div class="remember">
          <label class="check">
            <input
              type="checkbox"
              checked={form.existing}
              onChange={(ev: Event) => {
                form.existing = (ev.target as HTMLInputElement).checked;
              }}
            />
            {t('relays.existing')}
          </label>
        </div>
        <div class="existing" hidden={!form.existing}>
          <Field label={t('setup.email')}>
            <input
              type="text"
              inputmode="email"
              spellcheck="false"
              placeholder="you@example.org"
              autocomplete="off"
              {...bind('addr')}
            />
          </Field>
          <Field label={t('setup.password')}>
            <input type="password" autocomplete="new-password" {...bind('password')} />
          </Field>
        </div>
      </div>
    ),
    [
      { label: t('cancel') },
      {
        label: t('relays.add'),
        primary: true,
        onClick: () =>
          form.existing
            ? client.addRelay(form.addr, form.password)
            : addNewRelay(client, form.relay.trim().toLowerCase() || DEFAULT_RELAY),
      },
    ],
  );
}

function addNewRelay(client: DcClient, host: string) {
  const add = (h: string) => client.addRelay(`${randomAlnum(9)}@${h}`, randomAlnum(22));
  if (host) return add(host);
  const used = new Set(client.selfAddrs().map(a => a.split('@')[1]));
  return createOnAnyRelay(
    client.config.bridgeUrl,
    RELAY_CANDIDATES.filter(c => !used.has(c)),
    add,
  );
}
