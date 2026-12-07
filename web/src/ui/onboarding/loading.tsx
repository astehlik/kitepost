import type { Ref } from 'vue';
import { t } from '../../i18n';
import { screen } from './screen';

/** Shown while the profile loads; `share` stays undefined while the app itself still loads. */
export function renderLoading(share: Ref<number | undefined>) {
  screen({ title: () => t('loading.title') }, () => (
    <div class="loading-profile">
      <progress aria-label={t('loading.title')} max="1" value={share.value} />
      <p class="hint">{t('loading.hint')}</p>
    </div>
  ));
}
