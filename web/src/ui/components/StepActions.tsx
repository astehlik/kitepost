import { defineComponent, type PropType } from 'vue';
import { t } from '../../i18n';

/** The footer of a step: closing and going back on the left, the step's way forward (the slot) on the right. */
export const StepActions = defineComponent({
  props: {
    back: Function as PropType<() => void>,
    close: Function as PropType<() => void>,
    /** Another way to leave the step without its action, e.g. "Later". */
    skip: Object as PropType<{ label: string; onClick: (ev: MouseEvent) => void }>,
  },
  setup(props, { slots }) {
    return () => (
      <div class="step-actions">
        {props.close ? (
          <button type="button" onClick={props.close}>
            {t('close')}
          </button>
        ) : null}
        {props.skip ? (
          <button type="button" onClick={props.skip.onClick}>
            {props.skip.label}
          </button>
        ) : null}
        {props.back ? (
          <button type="button" class="step-back" onClick={props.back}>
            {t('setup.back')}
          </button>
        ) : null}
        <span class="step-forward">{slots.default?.()}</span>
      </div>
    );
  },
});
