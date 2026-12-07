import { t } from '../../../i18n';
import { Icon } from '../../components/Icon';
import { ICONS } from '../../icons';

export function ViewHeader({ title, onClose }: { title: string; onClose: (ev: MouseEvent) => void }) {
  return (
    <header class="chathead">
      <button class="back" onClick={onClose}>
        ‹
      </button>
      <h2 class="who">{title}</h2>
      <button type="button" class="icon-button close" title={t('close')} aria-label={t('close')} onClick={onClose}>
        <Icon d={ICONS.close} />
      </button>
    </header>
  );
}
