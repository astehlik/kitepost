import { ref } from 'vue';
import { t } from '../../i18n';
import { popover } from './popover';
import type { Overlays } from './host';
import { EmojiPicker } from '../components/EmojiPicker';

const QUICK_REACTIONS = ['👍', '❤️', '😂', '😮', '😢', '🙏'];

export function openReactions(ov: Overlays, anchor: HTMLElement, react: (emoji: string) => void) {
  const more = ref(false);
  const choose = (emoji: string) => {
    close();
    react(emoji);
  };
  const close = popover(ov, anchor, () =>
    more.value ? (
      <EmojiPicker onPick={choose} />
    ) : (
      <div class="quick-reactions">
        {QUICK_REACTIONS.map(e => (
          <button type="button" class="emoji" onClick={() => choose(e)}>
            {e}
          </button>
        ))}
        <button
          type="button"
          class="emoji more"
          title={t('emoji.more')}
          aria-label={t('emoji.more')}
          onClick={() => {
            more.value = true;
          }}
        >
          ＋
        </button>
      </div>
    ),
  );
}
