import { ref, createApp, type VNodeChild } from 'vue';
import { t } from '../../i18n';
import { whileBusy } from '../lib/dom';
import { sendErrorKind } from '../lib/send-error';

export function errorDialog(e: unknown) {
  const raw = e instanceof Error ? e.message : String(e);
  const kind = sendErrorKind(raw);
  dialog(t('error.title'), () => [<p>{kind ? t(`sendError.${kind}`) : raw}</p>, kind ? <p class="error-detail">{raw}</p> : null],
    [{ label: t('ok'), primary: true }]);
}

/** A click handler that keeps its button busy while `job` runs and reports failures. */
export const busyClick = (job: () => Promise<unknown>) => (ev: Event) =>
  void whileBusy(ev.currentTarget as HTMLButtonElement, job).catch(errorDialog);

type DialogAction = {
  label: string | (() => string);
  primary?: boolean;
  /** Returning false keeps the dialog open; a thrown error is shown in it. */
  onClick?: (button: HTMLButtonElement) => boolean | void | Promise<boolean | void>;
};

/** Shows a modal `<dialog>` whose content Vue renders until it closes; `autofocus` picks the focused element. */
export function showModal(o: { class: string; label?: string; onClose?: () => void }, render: () => VNodeChild): HTMLDialogElement {
  const dlg = document.createElement('dialog');
  dlg.className = o.class;
  if (o.label) dlg.setAttribute('aria-label', o.label);
  const app = createApp({ render });
  app.mount(dlg);
  dlg.addEventListener('close', () => {
    o.onClose?.();
    app.unmount();
    dlg.remove();
  });
  document.body.append(dlg);
  dlg.showModal();
  return dlg;
}

export function dialog(title: string, body: () => VNodeChild, actions: DialogAction[]) {
  const error = ref<string>();
  const running = ref<DialogAction>();
  async function run(a: DialogAction, ev: MouseEvent) {
    if (running.value) return;
    const button = ev.currentTarget as HTMLButtonElement;
    running.value = a;
    error.value = undefined;
    try {
      if ((await a.onClick?.(button)) !== false) dlg.close();
    } catch (e) {
      error.value = e instanceof Error ? e.message : String(e);
    } finally {
      running.value = undefined;
    }
  }
  const dlg = showModal({ class: 'dialog' }, () => [
    <h2>{title}</h2>,
    <div>{body()}</div>,
    <p class="error" hidden={!error.value}>{error.value}</p>,
    <div class="actions">{actions.map(a =>
      <button class={a.primary ? 'primary' : undefined} disabled={!!running.value} aria-busy={running.value === a ? 'true' : undefined}
        onClick={(ev: MouseEvent) => void run(a, ev)}>{typeof a.label === 'function' ? a.label() : a.label}</button>)}
    </div>,
  ]);
  // Escape would close the dialog while its action is still running.
  dlg.addEventListener('cancel', ev => { if (running.value) ev.preventDefault(); });
  return dlg;
}

/** A dialog that only says something, one paragraph per entry of `text`. */
export function textDialog(title: string, text: string | string[], actions: DialogAction[]) {
  return dialog(title, () => [text].flat().map(p => <p>{p}</p>), actions);
}
