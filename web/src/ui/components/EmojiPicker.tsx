import { defineComponent, onMounted, ref, shallowRef, type PropType } from 'vue';
import { t } from '../../i18n';
import { loadEmojis, searchEmojis, type Emoji, type EmojiData } from '../lib/emoji';

/** A searchable emoji grid by category. */
export const EmojiPicker = defineComponent({
  props: { onPick: { type: Function as PropType<(emoji: string) => void>, required: true } },
  setup(props) {
    const data = shallowRef<EmojiData>();
    const query = ref('');
    const search = ref<HTMLInputElement>();
    void loadEmojis().then(d => {
      data.value = d;
    });
    // A popover mounts its content before it is in the document.
    onMounted(() => setTimeout(() => search.value?.focus()));

    const button = (e: Emoji) => (
      <button type="button" class="emoji" title={e.label} aria-label={e.label} onClick={() => props.onPick(e.unicode)}>
        {e.unicode}
      </button>
    );
    function grid() {
      const d = data.value;
      if (!d) return <p class="hint">{t('emoji.loading')}</p>;
      if (query.value.trim()) {
        const found = searchEmojis(d.emojis, query.value, 120);
        return found.length ? <div class="emoji-row">{found.map(button)}</div> : <p class="hint">{t('emoji.none')}</p>;
      }
      return d.groups.map(g => [
        <h3>{g.name}</h3>,
        <div class="emoji-row">{d.emojis.filter(e => e.group === g.id).map(button)}</div>,
      ]);
    }

    return () => {
      const d = data.value;
      return (
        <div
          class="emoji-picker"
          role="dialog"
          aria-label={t('emoji.title')}
          data-unsupported={d ? (d.unsupported ? d.unsupported.join(' ') || 'none' : 'unknown') : undefined}
        >
          <input
            type="search"
            ref={search}
            placeholder={t('emoji.search')}
            aria-label={t('emoji.search')}
            value={query.value}
            onInput={(ev: Event) => {
              query.value = (ev.target as HTMLInputElement).value;
            }}
          />
          <div class="emoji-grid">{grid()}</div>
        </div>
      );
    };
  },
});
