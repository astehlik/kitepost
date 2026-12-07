import { defineComponent, ref, type PropType, type VNode } from 'vue';
import { t } from '../../i18n';
import { avatarFromFile } from '../lib/avatar';
import { busyClick, errorDialog } from '../overlays/dialog';
import { useOverlays } from '../overlays/host';

export const AvatarPicker = defineComponent({
  props: {
    preview: { type: Function as PropType<() => VNode>, required: true },
    current: { type: Function as PropType<() => string | undefined>, required: true },
    set: { type: Function as PropType<(dataUrl: string | undefined) => Promise<unknown>>, required: true },
  },
  setup(props) {
    const ov = useOverlays();
    const picture = ref<HTMLInputElement>();
    const changed = ref(0);
    const redraw = () => {
      changed.value++;
    };
    function onChange() {
      const file = picture.value!.files?.[0];
      picture.value!.value = '';
      if (file)
        void avatarFromFile(file)
          .then(props.set)
          .then(redraw)
          .catch(e => errorDialog(ov, e));
    }
    return () => {
      void changed.value;
      return (
        <div class="avatar-row">
          {props.preview()}
          <div class="row">
            <button type="button" onClick={() => picture.value!.click()}>
              {t('profile.avatarChoose')}
            </button>
            {props.current() ? (
              <button
                type="button"
                onClick={busyClick(ov, async () => {
                  await props.set(undefined);
                  redraw();
                })}
              >
                {t('profile.avatarRemove')}
              </button>
            ) : null}
          </div>
          <input
            type="file"
            accept="image/*"
            hidden
            aria-label={t('profile.avatarChoose')}
            ref={picture}
            onChange={onChange}
          />
        </div>
      );
    };
  },
});
