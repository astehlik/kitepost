import { defineComponent, onBeforeUnmount, ref, type PropType } from 'vue';
import { t } from '../../i18n';

/** Copies `text()` and says so on the button for a moment. */
export const CopyButton = defineComponent({
  props: {
    label: { type: String, required: true },
    text: { type: Function as PropType<() => string>, required: true },
  },
  setup(props) {
    const flash = ref<string>();
    let timer: number | undefined;
    onBeforeUnmount(() => clearTimeout(timer));
    const copy = () =>
      navigator.clipboard.writeText(props.text()).then(
        () => {
          flash.value = t('invite.copied');
          clearTimeout(timer);
          timer = window.setTimeout(() => {
            flash.value = undefined;
          }, 2500);
        },
        () => {},
      );
    return () => (
      <button type="button" onClick={copy}>
        {flash.value ?? props.label}
      </button>
    );
  },
});
