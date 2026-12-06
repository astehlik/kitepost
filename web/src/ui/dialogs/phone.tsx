import { defineComponent, nextTick, onBeforeUnmount, onMounted, ref, watch, type PropType } from 'vue';
import type { DcClient } from '../../dc/client';
import { t } from '../../i18n';
import { ActionCard } from '../components/ActionCard';
import { QrCode } from '../components/QrCode';
import { ICONS, WAY_ICONS } from '../icons';
import { selectAll } from '../lib/dom';
import { dialog } from '../overlays/dialog';
import { useOverlays, type Overlays } from '../overlays/host';
import { exportDialog, PhoneSetup } from './devices';

type Step = 'ask' | 'existing' | 'install' | 'transfer' | 'restore' | 'done' | 'connect' | 'replace';

const DOWNLOAD_URL = 'https://get.delta.chat';

/** The invite code that makes the phone's own profile and this one verified contacts. */
const ConnectCode = defineComponent({
  props: { client: { type: Object as PropType<DcClient>, required: true } },
  setup(props) {
    const link = ref<string>();
    void props.client.inviteLink().then(l => { link.value = l; });
    return () => <div class="invite">
      <p>{t('connect.text')}</p>
      {link.value
        ? [<QrCode text={link.value} />, <input type="text" readonly value={link.value} aria-label={t('invite.link')} onFocus={selectAll} />]
        : <p class="hint">{t('phone.preparing')}</p>}
    </div>;
  },
});

/**
 * Asks how the phone relates to this profile and shows what fits: the profile for a new Delta Chat,
 * the profile as an additional one, or an invite code that only connects two profiles.
 */
export const PhoneWizard = defineComponent({
  props: {
    client: { type: Object as PropType<DcClient>, required: true },
    canHandoff: { type: Boolean, required: true },
    /** During setup: skips the phone in the first step, or continues after a code. */
    finish: Function as PropType<() => void>,
    /** Runs when the phone connected through the invite code. */
    connected: Function as PropType<() => void>,
  },
  setup(props) {
    const ov = useOverlays();
    const { client } = props;
    const path = ref<Step[]>(['ask']);
    const step = () => path.value[path.value.length - 1];
    const go = (to: Step) => { path.value = [...path.value, to]; };
    const back = () => { path.value = path.value.slice(0, -1); };
    /** The phone already has a profile, so this one is added as a further one. */
    const adding = ref(false);
    const root = ref<HTMLElement>();
    watch(path, () => void nextTick(() => root.value?.querySelector<HTMLElement>('.way-option, .wizard-next, .way-back')?.focus()));

    // The handshake runs over IMAP, so the client must be online while the code is shown.
    watch(path, () => { if (step() === 'connect') client.start(); });
    const onChange = (ev: Event) => {
      if (step() === 'connect' && (ev as CustomEvent<string>).detail === 'chats' && client.chats.size) props.connected?.();
    };
    onMounted(() => client.addEventListener('change', onChange));
    onBeforeUnmount(() => client.removeEventListener('change', onChange));

    function replace() {
      const blocked = ref(false);
      dialog(ov, t('unlock.deleteTitle'), () => [
        <p>{t('unlock.deleteText')}</p>,
        blocked.value ? <p class="error">{t('unlock.deleteBlocked')}</p> : null,
      ], [
        { label: t('cancel') },
        {
          label: t('delete'), primary: true, onClick: async () => {
            await client.deleteProfile(() => { blocked.value = true; });
            history.replaceState(null, '', `${location.pathname}${location.search}#setup=deltaChat`);
            location.reload();
          },
        },
      ]);
    }

    const numbered: Step[] = ['install', 'transfer', 'restore'];
    function heading(title: string) {
      const steps = numbered.filter(s => s !== 'install' || path.value.includes('install'));
      return <p class="legend">{t('phone.stepOf', { n: steps.indexOf(step()) + 1, total: steps.length, title })}</p>;
    }
    const next = (label: string, to: Step) => <div class="row"><button type="button" class="wizard-next" onClick={() => go(to)}>{label}</button></div>;

    function content() {
      switch (step()) {
        case 'ask': return <nav class="ways" aria-label={t('phone.ask')}>
          <p class="legend">{t('phone.ask')}</p>
          <div class="way-grid">
            <ActionCard icon={ICONS.download} title={t('phone.askNew')} text={t('phone.askNewText')} onClick={() => { adding.value = false; go('install'); }} />
            <ActionCard icon={WAY_ICONS.deltaChat} title={t('phone.askInstalled')} text={t('phone.askInstalledText')} onClick={() => { adding.value = false; go('transfer'); }} />
            <ActionCard icon={ICONS.group} title={t('phone.askExisting')} text={t('phone.askExistingText')} onClick={() => go('existing')} />
            {props.finish ? <ActionCard icon={WAY_ICONS.otherBrowser} title={t('phone.askSkip')} text={t('phone.askSkipText')} onClick={props.finish} /> : null}
          </div>
        </nav>;
        case 'existing': return <nav class="ways" aria-label={t('phone.existingAsk')}>
          <p class="legend">{t('phone.existingAsk')}</p>
          <div class="way-grid">
            <ActionCard icon={WAY_ICONS.new} title={t('phone.addProfile')} text={t('phone.addProfileText')} onClick={() => { adding.value = true; go('transfer'); }} />
            <ActionCard icon={ICONS.newChat} title={t('phone.connectOnly')} text={t('phone.connectOnlyText')} onClick={() => go('connect')} />
            <ActionCard icon={ICONS.trash} title={t('phone.replace')} text={t('phone.replaceText')} onClick={() => go('replace')} />
          </div>
        </nav>;
        case 'install': return [
          heading(t('phone.installTitle')),
          <p>{t('phone.installText')}</p>,
          <QrCode text={DOWNLOAD_URL} />,
          next(t('phone.installed'), 'transfer'),
        ];
        case 'transfer': return [
          heading(t('phone.transferTitle')),
          props.canHandoff
            ? [<PhoneSetup client={client} fetched={() => go('restore')} exported={() => go('restore')} transferred={() => go('done')} />]
            : [<p>{t('phone.exportText')}</p>,
              <div class="row"><button type="button" class="wizard-next" onClick={() => exportDialog(ov, client, () => go('restore'))}>{t('profile.export')}</button></div>],
        ];
        case 'restore': return [
          heading(t('phone.restoreTitle')),
          <ol class="steps">
            <li>{t('phone.restoreOpen')}</li>
            {adding.value ? <li>{t('phone.restoreAdd')}</li> : null}
            <li>{t('phone.restore')}</li>
          </ol>,
          <p class="hint">{t('phone.restoreWarn')}</p>,
        ];
        case 'done': return <p class="ok">{t('phone.transferred')}</p>;
        case 'connect': return <ConnectCode client={client} />;
        case 'replace': return [
          <p class="legend">{t('phone.replace')}</p>,
          <p>{t('phone.replaceDetail', { addr: client.config.addr })}</p>,
          <div class="row"><button type="button" class="danger wizard-next" onClick={replace}>{t('phone.replaceButton')}</button></div>,
        ];
      }
    }

    return () => <div class="phone-wizard" ref={root}>
      {path.value.length > 1 && step() !== 'done'
        ? <button type="button" class="link way-back" onClick={back}>{t('setup.back')}</button>
        : null}
      {content()}
      {props.finish && ['restore', 'done', 'connect'].includes(step())
        ? <button type="button" class="primary" onClick={props.finish}>{t('continue')}</button>
        : null}
    </div>;
  },
});

export function phoneDialog(ov: Overlays, client: DcClient, canHandoff: boolean) {
  dialog(ov, t('profile.phone'), () => <PhoneWizard client={client} canHandoff={canHandoff} />, [{ label: t('close'), primary: true }]);
}
