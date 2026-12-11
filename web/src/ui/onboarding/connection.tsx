import { shallowRef, watch, type VNodeChild } from 'vue';
import { RELAY_CANDIDATES } from '../../dc/autorelay';
import { transferRelayUrl } from '../../dc/transfer-link';
import { t } from '../../i18n';
import { relayAllowed } from '../../net/policy';
import type { Store } from '../../store';
import { ActionCard } from '../components/ActionCard';
import { StepActions } from '../components/StepActions';
import { localBridgeDialog } from '../dialogs/local-bridge';
import { CONNECTION_ICONS } from '../icons';
import { runtime, serverConnection, type AddressScope } from '../lib/config';
import { pageOverlays } from '../overlays/host';
import { leaveSetupUrl, setupStep, showStepInUrl } from './route';
import { screen } from './screen';
import { renderAccountSetup } from './setup';
import { onboarding } from './state';
import { renderPassphraseSetup } from './unlock';

const KEY = 'postmaennche-setup-connection';

/** The connection a new profile gets; kept for the tab, so that a reload keeps it. */
export const setupConnection = shallowRef(serverConnection);

export const setLocalBridge = (url: string | undefined) => {
  setupConnection.value = setupConnection.value.withLocal(url);
};

const choose = (scope: AddressScope, local?: string) => {
  setupConnection.value = setupConnection.value.withScope(scope, local);
};

export function loadConnection() {
  let saved: { scope?: AddressScope; local?: string } = {};
  try {
    saved = JSON.parse(sessionStorage.getItem(KEY) ?? '{}') as typeof saved;
  } catch {
    // Storage can be blocked.
  }
  const local = runtime.localBridge ? saved.local : undefined;
  const scope = saved.scope && connectionChoices().includes(saved.scope) ? saved.scope : undefined;
  setupConnection.value = serverConnection.withScope(scope, local);
  watch(setupConnection, c => {
    try {
      sessionStorage.setItem(KEY, JSON.stringify({ scope: c.scope, local: c.bridges.local }));
    } catch {
      // Storage can be blocked.
    }
  });
}

export function forgetConnection() {
  try {
    sessionStorage.removeItem(KEY);
  } catch {
    // Storage can be blocked.
  }
}

const inviteHost = () => onboarding.login?.addr.split('@')[1];
const transferHost = () =>
  onboarding.transfer ? transferRelayUrl(onboarding.transfer)?.hostname.replace(/\.$/, '') : undefined;

/** The kinds of address the connection step offers; with only one there is nothing to choose. */
export function connectionChoices(): AddressScope[] {
  const hosts = serverConnection.serverPolicy?.hosts ?? [];
  if (!hosts.length) return [];
  return [
    ...(hosts.includes(runtime.defaultRelay) ? (['own'] as const) : []),
    ...(serverConnection.otherServerRelays.length ? (['supported'] as const) : []),
    ...(runtime.localBridge ? (['other', 'all'] as const) : []),
  ];
}

export const connectionChoiceOffered = () => connectionChoices().length > 1;

/**
 * Asked only when the server's bridge limits the relays; with an invite or a transfer link only when
 * its relay needs the local bridge.
 */
export function connectionStepNeeded() {
  const host = onboarding.transfer ? transferHost() : inviteHost();
  if (onboarding.transfer && !host) return false;
  if (host) return runtime.localBridge && !relayAllowed(setupConnection.value.serverPolicy, host);
  return !!setupConnection.value.serverPolicy?.hosts.length;
}

/** Opens the connection from a step of the profile setup; choosing returns there. */
export function changeConnection(store: Store) {
  showStepInUrl('connection', { back: true });
  renderConnection(store);
}

function leaveConnection(store: Store) {
  if ((history.state as { back?: boolean } | null)?.back) return history.back();
  leaveSetupUrl();
  renderAccountSetup(store);
}

type SetupStep = 'connection' | 'passphrase' | 'profile';

/** "Step n of m" for the setup; without a connection to choose, the passphrase is the first step. */
export function setupLegend(step: SetupStep) {
  const steps: SetupStep[] = connectionStepNeeded()
    ? ['connection', 'passphrase', 'profile']
    : ['passphrase', 'profile'];
  return t('stepOf', { n: steps.indexOf(step) + 1, total: steps.length, title: t(`setup.step.${step}`) });
}

/** Before the passphrase, or with `store` when changed during the profile setup. */
export function renderConnection(store?: Store) {
  const next = () => {
    if (store) return leaveConnection(store);
    // A step from elsewhere, e.g. the phone wizard's "Use the phone's profile instead", stays for after the passphrase.
    if (!setupStep()) showStepInUrl('passphrase', null, true);
    renderPassphraseSetup();
  };
  const viaServer = (scope: AddressScope) => {
    choose(scope);
    next();
  };
  const viaLocal = (scope: AddressScope) =>
    localBridgeDialog(pageOverlays(), setupConnection.value.bridges.local, url => {
      choose(scope, url);
      next();
    });
  const choices = connectionChoices();

  screen(
    {
      title: () => t('connection.title'),
      legend: store ? undefined : () => setupLegend('connection'),
      wide: choices.length > 1,
      focus: '.way-go, .step-forward button',
    },
    () => {
      const c = setupConnection.value;
      const hosts = c.serverPolicy?.hosts ?? [];
      const others = c.otherServerRelays;
      const host = inviteHost();
      const transfer = transferHost();
      const own = runtime.defaultRelay;
      const example = RELAY_CANDIDATES.find(h => !hosts.includes(h));
      const inviteOnly = runtime.signup === 'invite' && hosts.includes(own);
      const invite = inviteOnly ? t('connection.invite', { host: own }) : '';
      const cards: Record<AddressScope, () => VNodeChild> = {
        own: () => (
          <ActionCard
            icon={CONNECTION_ICONS.own}
            title={t('connection.ownAddress', { domain: `@${own}` })}
            text={
              inviteOnly
                ? `${t('connection.serverAddressText')} ${t('connection.inviteShort', { host: own })}`
                : t('connection.serverAddressText')
            }
            onClick={() => viaServer('own')}
          />
        ),
        supported: () => (
          <ActionCard
            icon={CONNECTION_ICONS.supported}
            title={
              others.length === 1
                ? t('connection.ownAddress', { domain: `@${others[0]}` })
                : t('connection.supportedAddress')
            }
            text={t('connection.supportedAddressText')}
            onClick={() => viaServer('supported')}
            more={others.length === 1 ? undefined : supportedList(others)}
          />
        ),
        other: () => (
          <ActionCard
            icon={CONNECTION_ICONS.other}
            title={t('connection.otherAddress')}
            text={t('connection.otherAddressText', { example: `@${example}` })}
            onClick={() => viaLocal('other')}
          />
        ),
        all: () => (
          <ActionCard
            icon={CONNECTION_ICONS.all}
            title={t('connection.allAddresses')}
            text={t('connection.allAddressesText')}
            onClick={() => viaLocal('all')}
          />
        ),
      };
      return (
        <div class="connection">
          {transfer && !c.reaches(transfer) ? (
            <p class="notice">{t('connection.transferRelay', { host: transfer })}</p>
          ) : null}
          {choices.length > 1
            ? [<p>{t('connection.question')}</p>, <div class="way-grid">{choices.map(k => cards[k]())}</div>]
            : [
                hosts.length === 1 ? (
                  <p>{t('connection.onlyAddress', { domain: `@${hosts[0]}` })}</p>
                ) : (
                  [<p>{t('connection.onlyAddresses')}</p>, supportedList(hosts)]
                ),
                invite ? <p>{invite}</p> : null,
                <p class="hint">{t('connection.intro')}</p>,
              ]}
          {host && !c.reaches(host) ? <p class="notice">{t('connection.inviteRelay', { host })}</p> : null}
          {choices.length > 1 ? (
            store ? (
              <StepActions back={() => leaveConnection(store)} />
            ) : null
          ) : (
            <StepActions>
              <button class="primary" type="button" onClick={next}>
                {t('continue')}
              </button>
            </StepActions>
          )}
        </div>
      );
    },
  );
}

/** The addresses the server's bridge supports, folded away because the list can be long. */
export function supportedList(hosts: string[]) {
  return (
    <details class="supported">
      <summary>{t('connection.supported')}</summary>
      <ul>
        {hosts.map(h => (
          <li>@{h}</li>
        ))}
      </ul>
    </details>
  );
}

/** A link from a profile setup step to the connection. */
export function connectionLink(store: Store, label: string) {
  return (
    <button type="button" class="link" onClick={() => changeConnection(store)}>
      {label}
    </button>
  );
}
