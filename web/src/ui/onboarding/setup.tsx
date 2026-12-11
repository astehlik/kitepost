import { ref } from 'vue';
import { DcClient } from '../../dc/client';
import { handoffAvailable } from '../../dc/handoff';
import { t } from '../../i18n';
import { Store } from '../../store';
import { handoffBase, runtime, serverConnection } from '../lib/config';
import { createOnAnyRelay } from '../dialogs/relays';
import { WAY_ICONS } from '../icons';
import { screen } from './screen';
import { randomAlnum } from '../lib/encoding';
import { bind, formJob } from './form';
import { importView } from './import';
import { renderPhoneSetup } from './phone';
import { onboarding } from './state';
import { ActionCard } from '../components/ActionCard';
import { Field } from '../components/Field';
import { StepActions } from '../components/StepActions';
import { RelayChoice } from '../components/RelayChoice';
import {
  LocalBridgeRequired,
  localBridgeNote,
  localBridgeOffer,
  needsLocalBridge,
  setupLocalBridge,
} from './local-bridge-offer';

type Way = keyof typeof WAY_ICONS;

const ALL_WAYS: Way[] = ['new', 'deltaChat', 'otherBrowser', 'login'];
const ways = () => (serverConnection.canCreateAddress() ? ALL_WAYS : ALL_WAYS.filter(w => w !== 'new'));

/** The chosen way lives in the URL, so a reload or the browser's back button keeps the step. */
function wayFromUrl(): Way | undefined {
  const m = /^#setup=(\w+)$/.exec(location.hash);
  return m && (ways() as string[]).includes(m[1]) ? (m[1] as Way) : undefined;
}

function showWayInUrl(way?: Way) {
  if (wayFromUrl() === way) return;
  history.pushState(null, '', location.pathname + location.search + (way ? `#setup=${way}` : ''));
}

export const leaveSetupUrl = () => history.replaceState(null, '', location.pathname + location.search);

addEventListener('popstate', () => {
  if (onboarding.setupStore && document.querySelector('.onboarding')) renderAccountSetup(onboarding.setupStore);
});

/** First step: the ways to start, each explained, before anything is asked. */
export function renderAccountSetup(store: Store) {
  onboarding.setupStore = store;
  // An invite or transfer link already decides the way.
  if (onboarding.login) return renderWay(store, 'login');
  if (onboarding.transfer) return renderWay(store, 'otherBrowser');
  const chosen = wayFromUrl();
  if (chosen) return renderWay(store, chosen);
  screen({ title: () => t('setup.title'), wide: true, focus: '.way-option' }, () => (
    <nav class="ways" aria-label={t('way.legend')}>
      <p class="legend">{t('way.legend')}</p>
      <div class="way-grid">
        {ways().map(way => (
          <ActionCard
            icon={WAY_ICONS[way]}
            title={t(`way.${way}`)}
            text={t(`way.${way}Short`)}
            onClick={() => renderWay(store, way)}
          />
        ))}
      </div>
      {serverConnection.newAddressRelays()?.length === 0 ? (
        <p class="hint">{t(runtime.localBridge ? 'way.newInviteLocal' : 'way.newInvite')}</p>
      ) : null}
    </nav>
  ));
}

/** The bridge address under "Advanced", with `extra` fields before it. */
export function bridgeSettings() {
  const bridge = ref(runtime.bridgeUrl);
  return {
    url: () => bridge.value.trim() || runtime.bridgeUrl,
    render: (...extra: unknown[]) => (
      <details>
        <summary>{t('setup.advanced')}</summary>
        {extra}
        <Field label={t('setup.bridge')} hint={t('setup.bridgeHint')}>
          <input type="text" spellcheck="false" {...bind(bridge)} />
        </Field>
      </details>
    ),
  };
}

/** Second step: what the chosen way needs. */
function renderWay(store: Store, way: Way) {
  const fromInvite = !!onboarding.login;
  if (!fromInvite) showWayInUrl(way);
  const back = fromInvite
    ? undefined
    : () => {
        showWayInUrl();
        renderAccountSetup(store);
      };
  const content = way === 'new' || way === 'login' ? profileForm(store, way, back) : importView(store, way, back);
  screen(
    {
      title: () => t(`way.${way}`),
      badge: WAY_ICONS[way],
      focus:
        '.card > :is(form, .way) :is(input:not([type=hidden], [hidden], [readonly]), .step-forward button):not(details:not([open]) *)',
    },
    content,
  );
}

async function finishSetup(client: DcClient) {
  onboarding.login = undefined;
  onboarding.setupStore = undefined;
  leaveSetupUrl();
  renderPhoneSetup(client, await handoffAvailable(handoffBase(), client.config.addr));
}

function profileForm(store: Store, way: 'new' | 'login', back?: () => void) {
  const fromInvite = !!onboarding.login;
  const name = ref('');
  const addr = ref(onboarding.login?.addr ?? '');
  const password = ref(onboarding.login?.password ?? '');
  const connection = serverConnection;
  const viaLocal = way === 'new' && connection.newAddressViaLocalBridge();
  const fixedRelays = viaLocal ? undefined : connection.newAddressRelays();
  const relay = ref(connection.newAddressDefault());
  const autoRelay = !fixedRelays && !relay.value && connection.autoRelayCandidates().length > 0;
  const status = ref<string>();
  const advanced = bridgeSettings();
  const bridges = () => ({ server: advanced.url(), local: setupLocalBridge.value });
  const form = formJob();
  const setup = (params: { addr: string; password: string }) =>
    DcClient.setup(store, {
      ...params,
      displayName: name.value,
      bridges: bridges(),
    });
  const createOn = (host: string) => {
    status.value = t('setup.creatingOn', { host });
    return setup({ addr: `${randomAlnum(9)}@${host}`, password: randomAlnum(22) });
  };
  const createAutomatically = () => {
    status.value = t('setup.searchingRelay');
    return createOnAnyRelay(bridges(), connection.autoRelayCandidates(), createOn);
  };
  const formEl = ref<HTMLFormElement>();
  const localBridge = ref(false);
  const submit = form.submit(async () => {
    localBridge.value = false;
    try {
      if (viaLocal && !setupLocalBridge.value) throw new LocalBridgeRequired();
      const host = relay.value.trim().toLowerCase();
      const client =
        way === 'login'
          ? await setup({ addr: addr.value, password: password.value })
          : host
            ? await createOn(host)
            : await createAutomatically();
      await finishSetup(client);
    } catch (e) {
      localBridge.value = needsLocalBridge(e);
      throw e;
    } finally {
      status.value = undefined;
    }
  });

  return () => {
    const nameField = (
      <Field label={t('setup.displayName')}>
        <input type="text" maxlength="100" placeholder={t('setup.yourName')} {...bind(name)} />
      </Field>
    );
    const relayField = (
      <label class="field">
        <span>{t('setup.relay')}</span>
        <input
          type="text"
          required={!autoRelay}
          spellcheck="false"
          placeholder={autoRelay ? t('setup.relayAutoPlaceholder') : ''}
          {...bind(relay)}
        />
        <small>
          {autoRelay ? t('setup.relayHintAuto') : t('setup.relayHint')}{' '}
          <a href="https://chatmail.at/relays" target="_blank" rel="noopener noreferrer">
            {t('setup.relayList')}
          </a>
        </small>
      </label>
    );
    return (
      <form class={form.busy.value ? 'busy' : ''} onSubmit={submit} ref={formEl}>
        {way === 'new' ? <p>{t('setup.newText')}</p> : fromInvite ? null : <p>{t('setup.existingHint')}</p>}
        {way === 'login'
          ? [
              <Field
                label={t('setup.email')}
                hint={
                  !fromInvite && connection.policy?.hosts.length
                    ? t('setup.allowedRelays', { hosts: connection.policy.hosts.join(', ') })
                    : undefined
                }
              >
                <input
                  type="text"
                  inputmode="email"
                  spellcheck="false"
                  placeholder="you@example.org"
                  autocomplete="username"
                  required
                  {...bind(addr)}
                />
              </Field>,
              !fromInvite && connection.policy?.hosts.length ? localBridgeNote() : null,
              <Field label={t('setup.password')}>
                <input type="password" autocomplete="current-password" required {...bind(password)} />
              </Field>,
              nameField,
            ]
          : [
              nameField,
              fixedRelays ? (
                <RelayChoice
                  hosts={fixedRelays}
                  value={relay.value}
                  onChange={h => {
                    relay.value = h;
                  }}
                />
              ) : viaLocal ? (
                localBridgeNote(t('setup.newViaLocal'))
              ) : autoRelay ? (
                <p class="hint">{t('setup.relayAuto')}</p>
              ) : (
                relayField
              ),
            ]}
        {advanced.render(way === 'new' && autoRelay ? relayField : null)}
        <p class="hint" hidden={!status.value}>
          {status.value}
        </p>
        {form.errorLine()}
        {localBridge.value ? localBridgeOffer(() => formEl.value?.requestSubmit()) : null}
        <StepActions back={back}>
          <button class="primary" type="submit">
            {t(way === 'new' ? 'setup.create' : 'setup.login')}
          </button>
        </StepActions>
      </form>
    );
  };
}
