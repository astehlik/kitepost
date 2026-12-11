import { defineComponent, ref, watch } from 'vue';
import { MAX_RELAYS } from '../../../dc/client';
import { getLanguage, LANGUAGES, setLanguage, t, type Lang } from '../../../i18n';
import { canHandoff, runtime } from '../../lib/config';
import { localBridgeDialog } from '../../dialogs/local-bridge';
import { bridgePolicy, relayAllowed, type BridgePolicy } from '../../../net/policy';
import { addRelayDialog, editRelayDialog } from '../../dialogs/relays';
import { blockedDialog } from '../../dialogs/contacts';
import { exportDialog, transferDialog } from '../../dialogs/devices';
import { phoneDialog } from '../../dialogs/phone';
import {
  DATE_LOCALES,
  dateLocale,
  getDateLocale,
  setDateLocale,
  type DateLocale,
  formatFingerprint,
} from '../../lib/format';
import { getTheme, setTheme, THEMES, type Theme } from '../../lib/theme';
import { textDialog, busyClick, errorDialog } from '../../overlays/dialog';
import { EXPORT_ICON, ICONS, WAY_ICONS } from '../../icons';
import { askNotifications, notificationState } from '../../lib/notifications';
import { IconButton } from '../../components/IconButton';
import { Avatar } from '../../components/Avatar';
import { AvatarPicker } from '../../components/AvatarPicker';
import { viewProps } from './parts';
import { Section } from '../../components/Section';
import { ViewHeader } from './ViewHeader';
import { Field } from '../../components/Field';
import { ActionCard } from '../../components/ActionCard';
import { BuildInfo } from '../../components/BuildInfo';
import { useMain, VIEW_CHANGES } from '../state';
import { useOverlays } from '../../overlays/host';

const selected = (ev: Event) => (ev.target as HTMLSelectElement).value;

/** The profile and the settings of this browser, saved as soon as they change. */
export const SettingsView = defineComponent({
  props: viewProps,
  setup(props) {
    const ov = useOverlays();
    const main = useMain();
    const { client } = main;
    const save = (f: () => unknown) => {
      void Promise.resolve()
        .then(f)
        .catch(e => errorDialog(ov, e));
    };
    const name = ref(client.config.displayName);
    const policy = ref<BridgePolicy>();
    void bridgePolicy(client.config.bridges.server).then(p => {
      policy.value = p;
    });
    watch(
      () => {
        main.version(...VIEW_CHANGES);
        return client.config.displayName;
      },
      v => {
        name.value = v;
      },
    );
    const remembered = ref(false);
    void client.isRemembered().then(on => {
      remembered.value = on;
    });
    const permissionAsked = ref(0);

    const check = (checked: boolean, onChange: (on: boolean) => void, label: string, hint: string) => (
      <div class="remember">
        <label class="check">
          <input
            type="checkbox"
            checked={checked}
            onChange={(ev: Event) => onChange((ev.target as HTMLInputElement).checked)}
          />
          {label}
        </label>
        <small class="hint">{hint}</small>
      </div>
    );

    function permission() {
      void permissionAsked.value;
      const state = notificationState();
      return (
        <div class="notify-permission">
          {state === 'default' ? (
            <button
              onClick={busyClick(ov, () =>
                askNotifications().then(() => {
                  permissionAsked.value++;
                }),
              )}
            >
              {t('notify.enable')}
            </button>
          ) : state === 'unsupported' ? null : (
            <small class="hint">{t(state === 'denied' ? 'notify.denied' : 'notify.granted')}</small>
          )}
        </div>
      );
    }

    function relays() {
      const addrs = client.selfAddrs();
      const local = client.config.bridges.local;
      const viaServer = (a: string) => relayAllowed(policy.value, client.relayHost(a) ?? a.split('@')[1]);
      const setUpLocal = () => localBridgeDialog(ov, local, url => client.setLocalBridge(url));
      const remove = (a: string) =>
        textDialog(ov, t('relays.removeAsk', { addr: a }), t('relays.removeText'), [
          { label: t('cancel') },
          { label: t('relays.remove'), primary: true, onClick: () => client.removeRelay(a) },
        ]);
      return (
        <Section title={t('settings.relays')}>
          <p>{t('relays.hint')}</p>
          <ul class="relays">
            {addrs.map(a => (
              <li key={a}>
                <span>
                  {a}
                  {viaServer(a) ? null : local ? (
                    <small class="hint">{t('relays.viaLocal')}</small>
                  ) : (
                    <small class="error">{t('relays.notAllowed')}</small>
                  )}
                </span>
                {
                  <IconButton
                    class="icon-button"
                    d={ICONS.edit}
                    label={t('relays.edit')}
                    onClick={() => editRelayDialog(ov, client, a)}
                  />
                }
                {addrs.length > 1 ? (
                  <IconButton
                    class="icon-button"
                    d={ICONS.trash}
                    label={t('relays.remove')}
                    onClick={() => remove(a)}
                  />
                ) : null}
              </li>
            ))}
          </ul>
          {runtime.localBridge && local && addrs.every(viaServer) ? (
            <div class="local-bridge-status">
              <p>{t('localBridge.unused', { url: local })}</p>
              <div class="row">
                <button type="button" onClick={() => save(() => client.setLocalBridge(undefined))}>
                  {t('localBridge.remove')}
                </button>
              </div>
            </div>
          ) : runtime.localBridge && local ? (
            <div class="local-bridge-status">
              <p>{t('localBridge.current', { url: local })}</p>
              <div class="row">
                <button type="button" onClick={setUpLocal}>
                  {t('localBridge.change')}
                </button>
              </div>
            </div>
          ) : runtime.localBridge && !addrs.every(viaServer) ? (
            <div class="row">
              <button type="button" onClick={setUpLocal}>
                {t('localBridge.use')}
              </button>
            </div>
          ) : null}
          {addrs.length < MAX_RELAYS ? (
            <div class="row">
              <button type="button" onClick={() => void addRelayDialog(ov, client)}>
                {t('relays.add')}
              </button>
            </div>
          ) : null}
        </Section>
      );
    }

    return () => {
      main.version(...VIEW_CHANGES);
      const { config } = client;
      const example = new Date();
      return (
        <div class="settings">
          <ViewHeader title={t('settings.title')} onClose={props.close} />
          <div class="settings-body">
            <Section title={t('settings.profile')}>
              <div class="field">
                <span>{t('profile.avatar')}</span>
                <AvatarPicker
                  preview={() => (
                    <Avatar name={config.displayName || t('me')} hueKey={config.addr} image={config.avatar} />
                  )}
                  current={() => config.avatar}
                  set={v => client.setAvatar(v)}
                />
                <small class="hint">{t('profile.avatarHint')}</small>
              </div>
              <Field label={t('setup.displayName')}>
                <input
                  type="text"
                  maxlength="100"
                  value={name.value}
                  onInput={(ev: Event) => {
                    name.value = (ev.target as HTMLInputElement).value;
                  }}
                  onChange={() => save(() => client.setDisplayName(name.value))}
                />
              </Field>
              <div class="profile-info">
                <small>{t('profile.address', { addr: config.addr })}</small>
                <small>{t('profile.fingerprint', { fp: formatFingerprint(config.fingerprint) })}</small>
              </div>
            </Section>
            {relays()}
            <Section title={t('settings.appearance')}>
              <Field label={t('language')}>
                <select aria-label={t('language')} onChange={(ev: Event) => setLanguage(selected(ev) as Lang)}>
                  {Object.entries(LANGUAGES).map(([code, label]) => (
                    <option value={code} selected={code === getLanguage()}>
                      {label}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label={t('settings.theme')}>
                <select onChange={(ev: Event) => setTheme(selected(ev) as Theme)}>
                  {THEMES.map(v => (
                    <option value={v} selected={getTheme() === v}>
                      {t(`theme.${v}`)}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label={t('profile.dateFormat')}>
                <select onChange={(ev: Event) => setDateLocale(selected(ev) as DateLocale)}>
                  {DATE_LOCALES.map(l => (
                    <option value={l} selected={getDateLocale() === l}>
                      {`${t(`date.${l}`)} – ${example.toLocaleString(dateLocale(l), { dateStyle: 'short', timeStyle: 'short' })}`}
                    </option>
                  ))}
                </select>
              </Field>
            </Section>
            <Section title={t('settings.chats')}>
              {check(
                client.readReceipts,
                on => save(() => client.setReadReceipts(on)),
                t('profile.readReceipts'),
                t('profile.readReceiptsHint'),
              )}
              <Field label={t('profile.notify')} hint={t('profile.notifyHint')}>
                <select
                  onChange={(ev: Event) =>
                    save(() => client.setNotifyDetails(selected(ev) as 'all' | 'sender' | 'none'))
                  }
                >
                  {(['all', 'sender', 'none'] as const).map(v => (
                    <option value={v} selected={client.notifyDetails === v}>
                      {t(
                        v === 'all'
                          ? 'profile.notifyAll'
                          : v === 'sender'
                            ? 'profile.notifySender'
                            : 'profile.notifyNone',
                      )}
                    </option>
                  ))}
                </select>
              </Field>
              {permission()}
              <div class="row">
                <button onClick={() => blockedDialog(ov, client)}>{t('contact.blockedTitle')}</button>
              </div>
            </Section>
            <Section title={t('settings.devices')}>
              {config.secured ? null : <p class="warning callout">{t('backup.unsecured')}</p>}
              <div class="way-grid">
                <ActionCard
                  icon={WAY_ICONS.deltaChat}
                  title={t('profile.phone')}
                  text={t('devices.phoneText')}
                  onClick={() => phoneDialog(ov, client, canHandoff)}
                />
                <ActionCard
                  icon={WAY_ICONS.otherBrowser}
                  title={t('transfer.button')}
                  text={t('devices.transferText')}
                  onClick={() => transferDialog(ov, client)}
                />
                <ActionCard
                  icon={EXPORT_ICON}
                  title={t('profile.export')}
                  text={t('devices.exportText')}
                  onClick={() => exportDialog(ov, client)}
                />
              </div>
            </Section>
            <Section title={t('settings.browser')}>
              {check(
                remembered.value,
                on => {
                  remembered.value = on;
                  save(() => client.setRemembered(on));
                },
                t('remember.label'),
                t('remember.hint'),
              )}
              <div class="row">
                <button
                  onClick={busyClick(ov, async () => {
                    await client.setRemembered(false);
                    location.reload();
                  })}
                >
                  {t('profile.lock')}
                </button>
              </div>
            </Section>
            <Section title={t('settings.version')}>
              <BuildInfo />
              <a class="licenses" href="licenses.txt" target="_blank" rel="noopener noreferrer">
                {t('settings.licenses')}
              </a>
            </Section>
          </div>
        </div>
      );
    };
  },
});
