import { defineComponent, onMounted, ref, watch } from 'vue';
import { qrSvg } from '../../wasm';
import { trustedSvg } from '../lib/dom';

export const QrCode = defineComponent({
  props: { text: { type: String, required: true } },
  setup(props) {
    const el = ref<HTMLElement>();
    const draw = () => el.value?.replaceChildren(trustedSvg(qrSvg(props.text)));
    onMounted(draw);
    watch(() => props.text, draw);
    return () => <div class="qr" ref={el} data-text={props.text} />;
  },
});
