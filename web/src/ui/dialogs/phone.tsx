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
import { StepActions } from '../components/StepActions';
import { onPhone } from '../lib/device';

type Step = 'ask' | 'existing' | 'install' | 'transfer' | 'restore' | 'done' | 'connect' | 'replace';

const DOWNLOAD_URL = 'https://get.delta.chat';

/** The invite code that makes the phone's own profile and this one verified contacts. */
const ConnectCode = defineComponent({
  props: {
    client: { type: Object as PropType<DcClient>, required: true },
    /** Delta Chat is on this device, so the link opens it instead of a code to scan. */
    here: { type: Boolean, required: true },
  },
  setup(props) {
    const link = ref<string>();
    void props.client.inviteLink().then(l => {
      link.value = l;
    });
    return () => (
      <div class="invite">
        <p>{t(props.here ? 'connect.textHere' : 'connect.text')}</p>
        {!link.value ? (
          <p class="hint">{t('phone.preparing')}</p>
        ) : props.here ? (
          <p>
            <a class="button primary" href={link.value}>
              {t('connect.open')}
            </a>
          </p>
        ) : (
          [
            <QrCode text={link.value} />,
            <input type="text" readonly value={link.value} aria-label={t('invite.link')} onFocus={selectAll} />,
          ]
        )}
      </div>
    );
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
    /** In a dialog: closes it. */
    close: Function as PropType<() => void>,
  },
  setup(props) {
    const ov = useOverlays();
    const { client } = props;
    /** Postmännche runs on the phone itself: no codes to scan, the backup file lands on this device. */
    const here = onPhone();
    const canHandoff = props.canHandoff && !here;
    const path = ref<Step[]>(['ask']);
    const step = () => path.value[path.value.length - 1];
    const go = (to: Step) => {
      path.value = [...path.value, to];
    };
    const back = () => {
      path.value = path.value.slice(0, -1);
    };
    /** The phone already has a profile, so this one is added as a further one. */
    const adding = ref(false);
    /** The handoff code is shown, which the phone may fetch without Postmännche noticing it. */
    const codeShown = ref(false);
    const root = ref<HTMLElement>();
    watch(
      path,
      () =>
        void nextTick(() =>
          root.value?.querySelector<HTMLElement>('.way-option, .step-forward button, .step-back')?.focus(),
        ),
    );

    // The handshake runs over IMAP, so the client must be online while the code is shown.
    watch(path, () => {
      if (step() === 'connect') client.start();
    });
    const onChange = (ev: Event) => {
      if (step() === 'connect' && (ev as CustomEvent<string>).detail === 'chats' && client.chats.size)
        props.connected?.();
    };
    onMounted(() => client.addEventListener('change', onChange));
    onBeforeUnmount(() => client.removeEventListener('change', onChange));

    function replace() {
      const blocked = ref(false);
      dialog(
        ov,
        t('unlock.deleteTitle'),
        () => [
          <p>{t('unlock.deleteText')}</p>,
          blocked.value ? <p class="error">{t('unlock.deleteBlocked')}</p> : null,
        ],
        [
          { label: t('cancel') },
          {
            label: t('delete'),
            primary: true,
            onClick: async () => {
              await client.deleteProfile(() => {
                blocked.value = true;
              });
              history.replaceState(null, '', `${location.pathname}${location.search}#setup=deltaChat`);
              location.reload();
            },
          },
        ],
      );
    }

    const numbered: Step[] = ['install', 'transfer', 'restore'];
    function heading(title: string) {
      const steps = numbered.filter(s => s !== 'install' || path.value.includes('install'));
      return <p class="legend">{t('phone.stepOf', { n: steps.indexOf(step()) + 1, total: steps.length, title })}</p>;
    }

    function content() {
      switch (step()) {
        case 'ask':
          return (
            <nav class="ways" aria-label={t(here ? 'phone.askHere' : 'phone.ask')}>
              <p class="legend">{t(here ? 'phone.askHere' : 'phone.ask')}</p>
              <div class="way-grid">
                <ActionCard
                  icon={ICONS.download}
                  title={t('phone.askNew')}
                  text={t('phone.askNewText')}
                  onClick={() => {
                    adding.value = false;
                    go('install');
                  }}
                />
                <ActionCard
                  icon={WAY_ICONS.deltaChat}
                  title={t('phone.askInstalled')}
                  text={t('phone.askInstalledText')}
                  onClick={() => {
                    adding.value = false;
                    go('transfer');
                  }}
                />
                <ActionCard
                  icon={ICONS.group}
                  title={t('phone.askExisting')}
                  text={t('phone.askExistingText')}
                  onClick={() => go('existing')}
                />
                {props.finish ? (
                  <ActionCard
                    icon={WAY_ICONS.otherBrowser}
                    title={t('phone.askSkip')}
                    text={t('phone.askSkipText')}
                    onClick={props.finish}
                  />
                ) : null}
              </div>
            </nav>
          );
        case 'existing':
          return (
            <nav class="ways" aria-label={t('phone.existingAsk')}>
              <p class="legend">{t('phone.existingAsk')}</p>
              <div class="way-grid">
                <ActionCard
                  icon={WAY_ICONS.new}
                  title={t('phone.addProfile')}
                  text={t('phone.addProfileText')}
                  onClick={() => {
                    adding.value = true;
                    go('transfer');
                  }}
                />
                <ActionCard
                  icon={ICONS.newChat}
                  title={t('phone.connectOnly')}
                  text={t('phone.connectOnlyText')}
                  onClick={() => go('connect')}
                />
                <ActionCard
                  icon={ICONS.trash}
                  title={t('phone.replace')}
                  text={t('phone.replaceText')}
                  onClick={() => go('replace')}
                />
              </div>
            </nav>
          );
        case 'install':
          return here
            ? [
                heading(t('phone.installTitle')),
                <p>{t('phone.installHereText')}</p>,
                <p>
                  <a class="button" href={DOWNLOAD_URL} target="_blank" rel="noopener noreferrer">
                    {t('phone.installTitle')}
                  </a>
                </p>,
              ]
            : [heading(t('phone.installTitle')), <p>{t('phone.installText')}</p>, <QrCode text={DOWNLOAD_URL} />];
        case 'transfer':
          return [
            heading(t('phone.transferTitle')),
            canHandoff ? (
              <PhoneSetup
                client={client}
                fetched={() => go('restore')}
                exported={() => go('restore')}
                transferred={() => go('done')}
                codeShown={(shown: boolean) => {
                  codeShown.value = shown;
                }}
              />
            ) : (
              <p>{t(here ? 'phone.exportHereText' : 'phone.exportText')}</p>
            ),
          ];
        case 'restore':
          return [
            heading(t('phone.restoreTitle')),
            <ol class="steps">
              <li>{t('phone.restoreOpen')}</li>
              {adding.value ? <li>{t('phone.restoreAdd')}</li> : null}
              <li>{t('phone.restore')}</li>
            </ol>,
            <p class="hint">{t('phone.restoreWarn')}</p>,
          ];
        case 'done':
          return <p class="ok">{t('phone.transferred')}</p>;
        case 'connect':
          return <ConnectCode client={client} here={here} />;
        case 'replace':
          return [
            <p class="legend">{t('phone.replace')}</p>,
            <p>{t('phone.replaceDetail', { addr: client.config.addr })}</p>,
          ];
      }
    }

    /** The button on the right that leads on from the current step. */
    function forward() {
      const to = (label: string, next: Step) => (
        <button type="button" class="primary" onClick={() => go(next)}>
          {label}
        </button>
      );
      switch (step()) {
        case 'install':
          return to(t('phone.installed'), 'transfer');
        case 'transfer':
          if (!canHandoff) {
            return (
              <button type="button" class="primary" onClick={() => exportDialog(ov, client, () => go('restore'))}>
                {t('phone.export')}
              </button>
            );
          }
          return codeShown.value ? to(t('phone.saved'), 'restore') : null;
        case 'replace':
          return (
            <button type="button" class="danger" onClick={replace}>
              {t('phone.replaceButton')}
            </button>
          );
        case 'restore':
        case 'done':
        case 'connect': {
          // On a phone the connect step's main action is opening the invite in Delta Chat.
          const cls = step() === 'connect' && here ? undefined : 'primary';
          if (props.finish)
            return (
              <button type="button" class={cls} onClick={props.finish}>
                {t('continue')}
              </button>
            );
          return props.close ? (
            <button type="button" class={cls} onClick={props.close}>
              {t('phone.finished')}
            </button>
          ) : null;
        }
        default:
          return null;
      }
    }

    const finalStep = () => ['restore', 'done', 'connect'].includes(step());
    return () => {
      const next = forward();
      const goBack = path.value.length > 1 && step() !== 'done' ? back : undefined;
      const close = finalStep() ? undefined : props.close;
      return (
        <div class="phone-wizard" ref={root}>
          {content()}
          {next || goBack || close ? (
            <StepActions back={goBack} close={close}>
              {next}
            </StepActions>
          ) : null}
        </div>
      );
    };
  },
});

export function phoneDialog(ov: Overlays, client: DcClient, canHandoff: boolean) {
  const dlg = dialog(
    ov,
    t('profile.phone'),
    () => <PhoneWizard client={client} canHandoff={canHandoff} close={() => dlg.close()} />,
    [],
  );
}
