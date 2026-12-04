import { defineComponent, ref, watch, type PropType } from 'vue';
import { MAX_RELAYS } from '../../../dc/client';
import { getLanguage, LANGUAGES, setLanguage, t, type Lang } from '../../../i18n';
import { canHandoff } from '../../lib/config';
import { addRelayDialog, editRelayDialog } from '../../dialogs/relays';
import { blockedDialog } from '../../dialogs/contacts';
import { exportDialog, phoneDialog, transferDialog } from '../../dialogs/devices';
import { DATE_LOCALES, dateLocale, getDateLocale, setDateLocale, type DateLocale, formatFingerprint } from '../../lib/format';
import { getTheme, setTheme, THEMES, type Theme } from '../../lib/theme';
import { textDialog, busyClick, errorDialog } from '../../overlays/dialog';
import { EXPORT_ICON, ICONS, WAY_ICONS } from '../../icons';
import { askNotifications, notificationState } from '../../lib/notifications';
import { IconButton } from '../../components/IconButton';
import { Avatar } from '../../components/Avatar';
import { AvatarPicker } from '../../components/AvatarPicker';
import { actionCard, field, section } from '../../components/form';
import { viewHeader, viewProps } from './parts';

const selected = (ev: Event) => (ev.target as HTMLSelectElement).value;

/** The profile and the settings of this browser, saved as soon as they change. */
export const SettingsView = defineComponent({
  props: {
    ...viewProps,
    /** Redraws the main view after the language changed. */
    rebuild: { type: Function as PropType<() => void>, required: true },
  },
  setup(props) {
    const { client, rebuild } = props;
    const save = (f: () => unknown) => { void Promise.resolve().then(f).catch(errorDialog); };
    const name = ref(client.config.displayName);
    watch(() => { void props.rev.value; return client.config.displayName; }, v => { name.value = v; });
    const remembered = ref(false);
    void client.isRemembered().then(on => { remembered.value = on; });
    const permissionAsked = ref(0);

    const check = (checked: boolean, onChange: (on: boolean) => void, label: string, hint: string) =>
      <div class="remember">
        <label class="check">
          <input type="checkbox" checked={checked} onChange={(ev: Event) => onChange((ev.target as HTMLInputElement).checked)} />{label}
        </label>
        <small class="hint">{hint}</small>
      </div>;

    function permission() {
      void permissionAsked.value;
      const state = notificationState();
      return <div class="notify-permission">
        {state === 'default'
          ? <button onClick={busyClick(() => askNotifications().then(() => { permissionAsked.value++; }))}>{t('notify.enable')}</button>
          : state === 'unsupported' ? null : <small class="hint">{t(state === 'denied' ? 'notify.denied' : 'notify.granted')}</small>}
      </div>;
    }

    function relays() {
      const addrs = client.selfAddrs();
      const remove = (a: string) => textDialog(t('relays.removeAsk', { addr: a }), t('relays.removeText'), [
        { label: t('cancel') },
        { label: t('relays.remove'), primary: true, onClick: () => client.removeRelay(a) },
      ]);
      return section(t('settings.relays'),
        <p>{t('relays.hint')}</p>,
        <ul class="relays">{addrs.map(a => <li key={a}>
          <span>{a}</span>
          {<IconButton class="icon-button" d={ICONS.edit} label={t('relays.edit')} onClick={() => editRelayDialog(client, a)} />}
          {addrs.length > 1 ? <IconButton class="icon-button" d={ICONS.trash} label={t('relays.remove')} onClick={() => remove(a)} /> : null}
        </li>)}</ul>,
        addrs.length < MAX_RELAYS ? <div class="row"><button type="button" onClick={() => addRelayDialog(client)}>{t('relays.add')}</button></div> : null);
    }

    return () => {
      void props.rev.value;
      const { config } = client;
      const example = new Date();
      return <div class="settings">
        {viewHeader(t('settings.title'), props.close)}
        <div class="settings-body">
          {section(t('settings.profile'),
            <div class="field">
              <span>{t('profile.avatar')}</span>
              <AvatarPicker preview={() => <Avatar name={config.displayName || t('me')} hueKey={config.addr} image={config.avatar} />}
                current={() => config.avatar} set={v => client.setAvatar(v)} />
              <small class="hint">{t('profile.avatarHint')}</small>
            </div>,
            field(t('setup.displayName'), <input type="text" maxlength="100" value={name.value}
              onInput={(ev: Event) => { name.value = (ev.target as HTMLInputElement).value; }}
              onChange={() => save(() => client.setDisplayName(name.value))} />),
            <div class="profile-info">
              <small>{t('profile.address', { addr: config.addr })}</small>
              <small>{t('profile.fingerprint', { fp: formatFingerprint(config.fingerprint) })}</small>
            </div>)}
          {relays()}
          {section(t('settings.appearance'),
            field(t('language'), <select aria-label={t('language')} onChange={(ev: Event) => { setLanguage(selected(ev) as Lang); rebuild(); }}>
              {Object.entries(LANGUAGES).map(([code, label]) => <option value={code} selected={code === getLanguage()}>{label}</option>)}
            </select>),
            field(t('settings.theme'), <select onChange={(ev: Event) => setTheme(selected(ev) as Theme)}>
              {THEMES.map(v => <option value={v} selected={getTheme() === v}>{t(`theme.${v}`)}</option>)}
            </select>),
            field(t('profile.dateFormat'), <select onChange={(ev: Event) => { setDateLocale(selected(ev) as DateLocale); rebuild(); }}>
              {DATE_LOCALES.map(l => <option value={l} selected={getDateLocale() === l}>
                {`${t(`date.${l}`)} – ${example.toLocaleString(dateLocale(l), { dateStyle: 'short', timeStyle: 'short' })}`}
              </option>)}
            </select>))}
          {section(t('settings.chats'),
            check(client.readReceipts, on => save(() => client.setReadReceipts(on)), t('profile.readReceipts'), t('profile.readReceiptsHint')),
            field(t('profile.notify'), <select onChange={(ev: Event) => save(() => client.setNotifyDetails(selected(ev) as 'all' | 'sender' | 'none'))}>
              {(['all', 'sender', 'none'] as const).map(v => <option value={v} selected={client.notifyDetails === v}>
                {t(v === 'all' ? 'profile.notifyAll' : v === 'sender' ? 'profile.notifySender' : 'profile.notifyNone')}
              </option>)}
            </select>, t('profile.notifyHint')),
            permission(),
            <div class="row"><button onClick={() => blockedDialog(client)}>{t('contact.blockedTitle')}</button></div>)}
          {section(t('settings.devices'),
            config.secured ? null : <p class="warning callout">{t('backup.unsecured')}</p>,
            <div class="way-grid">
              {canHandoff ? actionCard(WAY_ICONS.deltaChat, t('profile.phone'), t('devices.phoneText'), () => phoneDialog(client)) : null}
              {actionCard(WAY_ICONS.otherBrowser, t('transfer.button'), t('devices.transferText'), () => transferDialog(client))}
              {actionCard(EXPORT_ICON, t('profile.export'), t('devices.exportText'), () => exportDialog(client))}
            </div>)}
          {section(t('settings.browser'),
            check(remembered.value, on => { remembered.value = on; save(() => client.setRemembered(on)); }, t('remember.label'), t('remember.hint')),
            <div class="row">
              <button onClick={busyClick(async () => { await client.setRemembered(false); location.reload(); })}>{t('profile.lock')}</button>
            </div>)}
        </div>
      </div>;
    };
  },
});
