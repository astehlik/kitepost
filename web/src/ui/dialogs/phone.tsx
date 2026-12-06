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

type Step = 'ask' | 'existing' | 'install' | 'transfer' | 'add' | 'connect';
const PREVIOUS: Record<Step, Step | undefined> = { ask: undefined, existing: 'ask', install: 'ask', transfer: 'ask', add: 'existing', connect: 'existing' };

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
    const step = ref<Step>('ask');
    const root = ref<HTMLElement>();
    watch(step, () => void nextTick(() => root.value?.querySelector<HTMLElement>('.way-option, .way-back')?.focus()));

    // The handshake runs over IMAP, so the client must be online while the code is shown.
    watch(step, s => { if (s === 'connect') client.start(); });
    const onChange = (ev: Event) => {
      if (step.value === 'connect' && (ev as CustomEvent<string>).detail === 'chats' && client.chats.size) props.connected?.();
    };
    onMounted(() => client.addEventListener('change', onChange));
    onBeforeUnmount(() => client.removeEventListener('change', onChange));

    const exportStep = (text: string) => [
      <p>{text}</p>,
      <div class="row"><button type="button" onClick={() => exportDialog(ov, client)}>{t('profile.export')}</button></div>,
    ];

    function content() {
      switch (step.value) {
        case 'ask': return <nav class="ways" aria-label={t('phone.ask')}>
          <p class="legend">{t('phone.ask')}</p>
          <div class="way-grid">
            <ActionCard icon={ICONS.download} title={t('phone.askNew')} text={t('phone.askNewText')} onClick={() => { step.value = 'install'; }} />
            <ActionCard icon={WAY_ICONS.deltaChat} title={t('phone.askInstalled')} text={t('phone.askInstalledText')} onClick={() => { step.value = 'transfer'; }} />
            <ActionCard icon={ICONS.group} title={t('phone.askExisting')} text={t('phone.askExistingText')} onClick={() => { step.value = 'existing'; }} />
            {props.finish ? <ActionCard icon={WAY_ICONS.otherBrowser} title={t('phone.askSkip')} text={t('phone.askSkipText')} onClick={props.finish} /> : null}
          </div>
        </nav>;
        case 'existing': return <nav class="ways" aria-label={t('phone.existingAsk')}>
          <p class="legend">{t('phone.existingAsk')}</p>
          <div class="way-grid">
            <ActionCard icon={WAY_ICONS.new} title={t('phone.addProfile')} text={t('phone.addProfileText')} onClick={() => { step.value = 'add'; }} />
            <ActionCard icon={ICONS.newChat} title={t('phone.connectOnly')} text={t('phone.connectOnlyText')} onClick={() => { step.value = 'connect'; }} />
          </div>
        </nav>;
        case 'install': return props.canHandoff ? <PhoneSetup client={client} /> : exportStep(t('phone.exportInstall'));
        case 'transfer': return props.canHandoff
          ? [<p class="notice">{t('phone.installedHint')}</p>, <PhoneSetup client={client} />]
          : exportStep(t('phone.exportText'));
        case 'add': return [<p class="notice">{t('phone.addHint')}</p>, props.canHandoff ? <PhoneSetup client={client} /> : exportStep(t('phone.exportText'))];
        case 'connect': return <ConnectCode client={client} />;
      }
    }

    return () => <div class="phone-wizard" ref={root}>
      {PREVIOUS[step.value]
        ? <button type="button" class="link way-back" onClick={() => { step.value = PREVIOUS[step.value]!; }}>{t('setup.back')}</button>
        : null}
      {content()}
      {props.finish && step.value !== 'ask' && step.value !== 'existing'
        ? <button type="button" class="primary" onClick={props.finish}>{t('continue')}</button>
        : null}
    </div>;
  },
});

export function phoneDialog(ov: Overlays, client: DcClient, canHandoff: boolean) {
  dialog(ov, t('profile.phone'), () => <PhoneWizard client={client} canHandoff={canHandoff} />, [{ label: t('close'), primary: true }]);
}
