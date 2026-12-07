import { defineComponent, onMounted, ref, shallowRef, type PropType, type VNodeChild } from 'vue';
import { t } from '../../i18n';
import { whileBusy } from '../lib/dom';
import { sendErrorKind } from '../lib/send-error';
import { pageOverlays, type Overlays } from './host';

export function errorDialog(ov: Overlays, e: unknown) {
  const raw = e instanceof Error ? e.message : String(e);
  const kind = sendErrorKind(raw);
  // A failure that outlives its component still needs to be seen.
  dialog(
    ov.alive ? ov : pageOverlays(),
    t('error.title'),
    () => [<p>{kind ? t(`sendError.${kind}`) : raw}</p>, kind ? <p class="error-detail">{raw}</p> : null],
    [{ label: t('ok'), primary: true }],
  );
}

/** A click handler that keeps its button busy while `job` runs and reports failures. */
export const busyClick = (ov: Overlays, job: () => Promise<unknown>) => (ev: Event) =>
  void whileBusy(ev.currentTarget as HTMLButtonElement, job).catch(e => errorDialog(ov, e));

type DialogAction = {
  label: string | (() => string);
  primary?: boolean;
  /** Returning false keeps the dialog open; a thrown error is shown in it. */
  onClick?: (button: HTMLButtonElement) => boolean | void | Promise<boolean | void>;
};

export type ModalOptions = {
  class: string;
  label?: string;
  /** Runs once when the dialog goes, also when its owner unmounts. */
  onClose?: () => void;
  /** Gets the `<dialog>` once it is shown, e.g. for listeners. */
  onShown?: (dlg: HTMLDialogElement) => void;
};

export type Modal = { close(): void; readonly open: boolean; readonly element: HTMLDialogElement | undefined };

const ModalDialog = defineComponent({
  props: {
    cls: { type: String, required: true },
    label: String,
    content: { type: Function as PropType<() => VNodeChild>, required: true },
    shown: { type: Function as PropType<(dlg: HTMLDialogElement) => void>, required: true },
    closed: { type: Function as PropType<() => void>, required: true },
  },
  setup(props) {
    const el = ref<HTMLDialogElement>();
    // showModal() after the content is there, so that it focuses the `autofocus` element.
    onMounted(() => {
      el.value!.showModal();
      props.shown(el.value!);
    });
    return () => (
      <dialog ref={el} class={props.cls} aria-label={props.label} onClose={props.closed}>
        {props.content()}
      </dialog>
    );
  },
});

/** Shows a modal `<dialog>` with `render` as content until it is closed or its owner goes. */
export function showModal(ov: Overlays, o: ModalOptions, render: () => VNodeChild): Modal {
  const element = shallowRef<HTMLDialogElement>();
  let open = true;
  const close = ov.show(
    () => (
      <ModalDialog
        cls={o.class}
        label={o.label}
        content={render}
        shown={dlg => {
          element.value = dlg;
          o.onShown?.(dlg);
        }}
        closed={() => close()}
      />
    ),
    () => {
      open = false;
      o.onClose?.();
    },
  );
  return {
    close,
    get open() {
      return open;
    },
    get element() {
      return element.value;
    },
  };
}

export function dialog(
  ov: Overlays,
  title: string,
  body: () => VNodeChild,
  actions: DialogAction[],
  o: { onClose?: () => void; onShown?: (dlg: HTMLDialogElement) => void } = {},
): Modal {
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
  const button = (a: DialogAction) => (
    <button
      type="button"
      class={a.primary ? 'primary' : undefined}
      disabled={!!running.value}
      aria-busy={running.value === a ? 'true' : undefined}
      onClick={(ev: MouseEvent) => void run(a, ev)}
    >
      {typeof a.label === 'function' ? a.label() : a.label}
    </button>
  );
  // Actions that only close the dialog sit on the left, as in `StepActions`.
  const dismiss = actions.filter(a => !a.onClick && !a.primary);
  const forward = actions.filter(a => !dismiss.includes(a));
  const dlg = showModal(
    ov,
    {
      class: 'dialog',
      onClose: o.onClose,
      onShown: el => {
        // Escape would close the dialog while its action is still running.
        el.addEventListener('cancel', ev => {
          if (running.value) ev.preventDefault();
        });
        o.onShown?.(el);
      },
    },
    () => [
      <h2>{title}</h2>,
      <div>{body()}</div>,
      <p class="error" hidden={!error.value}>
        {error.value}
      </p>,
      actions.length ? (
        <div class="actions">
          {dismiss.map(button)}
          <span class="step-forward">{forward.map(button)}</span>
        </div>
      ) : null,
    ],
  );
  return dlg;
}

/** A dialog that only says something, one paragraph per entry of `text`. */
export function textDialog(ov: Overlays, title: string, text: string | string[], actions: DialogAction[]) {
  return dialog(ov, title, () => [text].flat().map(p => <p>{p}</p>), actions);
}
