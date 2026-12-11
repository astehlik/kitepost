import { ref } from 'vue';
import { DcClient } from '../../dc/client';
import { handoffAvailable } from '../../dc/handoff';
import { t } from '../../i18n';
import { Store } from '../../store';
import { handoffBase, runtime } from '../lib/config';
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
import { LocalBridgeRequired, localBridgeOffer, needsLocalBridge } from './local-bridge-offer';
import {
  connectionLink,
  forgetConnection,
  connectionChoiceOffered,
  renderConnection,
  setupConnection,
  setupLegend,
  supportedList,
} from './connection';
import { leaveSetupUrl, setupStep, showStepInUrl } from './route';

type Way = keyof typeof WAY_ICONS;

const ALL_WAYS: Way[] = ['new', 'deltaChat', 'otherBrowser', 'login'];
const ways = () => (setupConnection.value.canCreateAddress() ? ALL_WAYS : ALL_WAYS.filter(w => w !== 'new'));

function wayFromUrl(): Way | undefined {
  const step = setupStep();
  return step && (ways() as string[]).includes(step) ? (step as Way) : undefined;
}

/** What the profile forms keep while the connection is changed. */
const draft = { name: ref(''), addr: ref(''), password: ref('') };

addEventListener('popstate', () => {
  if (onboarding.setupStore && document.querySelector('.onboarding')) renderAccountSetup(onboarding.setupStore);
});

/** First step: the ways to start, each explained, before anything is asked. */
export function renderAccountSetup(store: Store) {
  onboarding.setupStore = store;
  if (setupStep() === 'connection') return renderConnection(store);
  // An invite or transfer link already decides the way.
  if (onboarding.login) return renderWay(store, 'login');
  if (onboarding.transfer) return renderWay(store, 'otherBrowser');
  const chosen = wayFromUrl();
  if (chosen) return renderWay(store, chosen);
  screen({ title: () => t('setup.title'), legend: () => setupLegend('profile'), wide: true, focus: '.way-go' }, () => (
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
      {setupConnection.value.newAddressRelays()?.length === 0 ? (
        <p class="hint">
          {t(setupConnection.value.newAddressViaLocalBridge() ? 'way.newInviteLocal' : 'way.newInvite', {
            host: runtime.defaultRelay,
          })}
        </p>
      ) : null}
      {connectionChoiceOffered() ? (
        <p class="hint connection-summary">
          {connectionSummary()} {connectionLink(store, t('connection.change'))}
        </p>
      ) : null}
    </nav>
  ));
}

function connectionSummary() {
  const c = setupConnection.value;
  const url = c.bridges.local ?? '';
  if (c.scope === 'all') return t('connection.summaryAll', { url });
  if (c.scope === 'other') return t('connection.summaryOther', { url });
  const hosts = c.scopeRelays ?? [];
  return hosts.length === 1 ? t('connection.summary', { domain: `@${hosts[0]}` }) : t('connection.summarySupported');
}

/** Second step: what the chosen way needs. */
function renderWay(store: Store, way: Way) {
  const fromInvite = !!onboarding.login;
  if (!fromInvite) showStepInUrl(way);
  const back = fromInvite
    ? undefined
    : () => {
        showStepInUrl();
        renderAccountSetup(store);
      };
  const content = way === 'new' || way === 'login' ? profileForm(store, way, back) : importView(store, way, back);
  screen(
    {
      title: () => t(`way.${way}`),
      legend: () => setupLegend('profile'),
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
  draft.name.value = draft.addr.value = draft.password.value = '';
  forgetConnection();
  leaveSetupUrl();
  renderPhoneSetup(client, await handoffAvailable(handoffBase(), client.config.addr));
}

function profileForm(store: Store, way: 'new' | 'login', back?: () => void) {
  const fromInvite = !!onboarding.login;
  const { name, addr, password } = draft;
  if (onboarding.login) {
    addr.value = onboarding.login.addr;
    password.value = onboarding.login.password;
  }
  const connection = setupConnection.value;
  const viaLocal = way === 'new' && connection.newAddressViaLocalBridge();
  const fixedRelays = viaLocal ? undefined : connection.newAddressRelays();
  const relay = ref(connection.newAddressDefault());
  const autoRelay = !fixedRelays && !relay.value && connection.autoRelayCandidates().length > 0;
  const status = ref<string>();
  const form = formJob();
  const setup = (params: { addr: string; password: string }) =>
    DcClient.setup(store, {
      ...params,
      displayName: name.value,
      bridges: setupConnection.value.bridges,
    });
  const createOn = (host: string) => {
    status.value = t('setup.creatingOn', { host });
    return setup({ addr: `${randomAlnum(9)}@${host}`, password: randomAlnum(22) });
  };
  const createAutomatically = () => {
    status.value = t('setup.searchingRelay');
    return createOnAnyRelay(setupConnection.value.bridges, connection.autoRelayCandidates(), createOn);
  };
  const formEl = ref<HTMLFormElement>();
  const localBridge = ref(false);
  const submit = form.submit(async () => {
    localBridge.value = false;
    try {
      if (viaLocal && !setupConnection.value.bridges.local) throw new LocalBridgeRequired();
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
    const otherRelay = (text?: string, label = t('connection.useOtherAddress')) =>
      text || connectionChoiceOffered() ? (
        <p class="hint">
          {text ? `${text} ` : null}
          {connectionChoiceOffered() ? connectionLink(store, label) : null}
        </p>
      ) : null;
    const loginHint = (hosts: string[]) =>
      hosts.length === 1 ? (
        otherRelay(t('connection.onlyAddress', { domain: `@${hosts[0]}` }))
      ) : (
        <div class="hint">
          {otherRelay(t('connection.onlyAddresses'))}
          {supportedList(hosts)}
        </div>
      );
    const newRelay = viaLocal
      ? [otherRelay(t('setup.newViaLocal'), t('connection.setUpLocal')), relayField]
      : fixedRelays?.length === 1
        ? otherRelay(t('setup.relayFixed', { host: fixedRelays[0] }))
        : fixedRelays
          ? [
              <RelayChoice
                hosts={fixedRelays}
                value={relay.value}
                onChange={h => {
                  relay.value = h;
                }}
              />,
              otherRelay(),
            ]
          : relayField;
    return (
      <form class={form.busy.value ? 'busy' : ''} onSubmit={submit} ref={formEl}>
        {way === 'new' ? <p>{t('setup.newText')}</p> : fromInvite ? null : <p>{t('setup.existingHint')}</p>}
        {way === 'login'
          ? [
              <Field label={t('setup.email')}>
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
              !fromInvite && !connection.reachesAnyRelay() ? loginHint(connection.policy?.hosts ?? []) : null,
              <Field label={t('setup.password')}>
                <input type="password" autocomplete="current-password" required {...bind(password)} />
              </Field>,
              nameField,
            ]
          : [nameField, newRelay]}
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
