import { ref } from 'vue';
import { RELAY_CANDIDATES } from '../../dc/autorelay';
import { DcClient } from '../../dc/client';
import { handoffAvailable } from '../../dc/handoff';
import { t } from '../../i18n';
import { Store } from '../../store';
import { DEFAULT_BRIDGE, DEFAULT_RELAY, handoffBase } from '../lib/config';
import { createOnAnyRelay } from '../dialogs/relays';
import { WAY_ICONS } from '../icons';
import { screen } from './screen';
import { randomAlnum } from '../lib/encoding';
import { actionCard, field } from '../components/form';
import { bind, formJob } from './form';
import { importView } from './import';
import { renderPhoneSetup, renderConnectPhone } from './phone';
import { onboarding } from './state';

type Way = keyof typeof WAY_ICONS;

const WAYS: Way[] = ['new', 'deltaChat', 'otherBrowser', 'login'];

/** The chosen way lives in the URL, so a reload or the browser's back button keeps the step. */
function wayFromUrl(): Way | undefined {
  const m = /^#setup=(\w+)$/.exec(location.hash);
  return m && (WAYS as string[]).includes(m[1]) ? m[1] as Way : undefined;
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
  screen({ title: () => t('setup.title'), wide: true, focus: '.way-option' }, () => <nav class="ways" aria-label={t('way.legend')}>
    <p class="legend">{t('way.legend')}</p>
    <div class="way-grid">
      {WAYS.map(way => actionCard(WAY_ICONS[way], t(`way.${way}`), t(`way.${way}Short`), () => renderWay(store, way)))}
    </div>
  </nav>);
}

/** The bridge address under "Advanced", with `extra` fields before it. */
export function bridgeSettings() {
  const bridge = ref(DEFAULT_BRIDGE);
  return {
    url: () => bridge.value.trim() || DEFAULT_BRIDGE,
    render: (...extra: unknown[]) => <details>
      <summary>{t('setup.advanced')}</summary>
      {extra}
      {field(t('setup.bridge'), <input type="text" spellcheck="false" {...bind(bridge)} />, t('setup.bridgeHint'))}
    </details>,
  };
}

/** Second step: what the chosen way needs. */
function renderWay(store: Store, way: Way) {
  const fromInvite = !!onboarding.login;
  if (!fromInvite) showWayInUrl(way);
  const back = fromInvite ? undefined : () => { showWayInUrl(); renderAccountSetup(store); };
  const content = way === 'new' || way === 'login' ? profileForm(store, way) : importView(store, way);
  screen({
    title: () => t(`way.${way}`), badge: WAY_ICONS[way], back,
    focus: '.card > :is(form, .way) :is(input:not([type=hidden]):not([readonly]), button)',
  }, content);
}

async function finishSetup(client: DcClient) {
  onboarding.login = undefined;
  onboarding.setupStore = undefined;
  leaveSetupUrl();
  if (await handoffAvailable(handoffBase(), client.config.addr)) renderPhoneSetup(client);
  else await renderConnectPhone(client);
}

function profileForm(store: Store, way: 'new' | 'login') {
  const fromInvite = !!onboarding.login;
  const name = ref('');
  const addr = ref(onboarding.login?.addr ?? '');
  const password = ref(onboarding.login?.password ?? '');
  const relay = ref(DEFAULT_RELAY);
  const status = ref<string>();
  const advanced = bridgeSettings();
  const form = formJob();
  const setup = (params: { addr: string; password: string }) =>
    DcClient.setup(store, { ...params, displayName: name.value, bridgeUrl: advanced.url() });
  const createOn = (host: string) => {
    status.value = t('setup.creatingOn', { host });
    return setup({ addr: `${randomAlnum(9)}@${host}`, password: randomAlnum(22) });
  };
  const createAutomatically = () => {
    status.value = t('setup.searchingRelay');
    return createOnAnyRelay(advanced.url(), RELAY_CANDIDATES, createOn);
  };
  const submit = form.submit(async () => {
    try {
      const host = relay.value.trim().toLowerCase();
      const client = way === 'login' ? await setup({ addr: addr.value, password: password.value })
        : host ? await createOn(host) : await createAutomatically();
      await finishSetup(client);
    } finally {
      status.value = undefined;
    }
  });

  return () => {
    const nameField = field(t('setup.displayName'), <input type="text" maxlength="100" placeholder={t('setup.yourName')} {...bind(name)} />);
    const relayField = <label class="field">
      <span>{t('setup.relay')}</span>
      <input type="text" required={!!DEFAULT_RELAY} spellcheck="false" placeholder={DEFAULT_RELAY ? '' : t('setup.relayAutoPlaceholder')} {...bind(relay)} />
      <small>
        {DEFAULT_RELAY ? t('setup.relayHint') : t('setup.relayHintAuto')}{' '}
        <a href="https://chatmail.at/relays" target="_blank" rel="noopener noreferrer">{t('setup.relayList')}</a>
      </small>
    </label>;
    return <form class={form.busy.value ? 'busy' : ''} onSubmit={submit}>
      {way === 'new' ? <p>{t('setup.newText')}</p> : fromInvite ? null : <p>{t('setup.existingHint')}</p>}
      {way === 'login'
        ? [
          field(t('setup.email'), <input type="text" inputmode="email" spellcheck="false" placeholder="you@example.org" autocomplete="username"
            required {...bind(addr)} />),
          field(t('setup.password'), <input type="password" autocomplete="current-password" required {...bind(password)} />),
          nameField,
        ]
        : [nameField, DEFAULT_RELAY ? relayField : <p class="hint">{t('setup.relayAuto')}</p>]}
      {advanced.render(way === 'new' && !DEFAULT_RELAY ? relayField : null)}
      <p class="hint" hidden={!status.value}>{status.value}</p>
      {form.errorLine()}
      <button class="primary" type="submit">{t(way === 'new' ? 'setup.create' : 'setup.login')}</button>
    </form>;
  };
}
