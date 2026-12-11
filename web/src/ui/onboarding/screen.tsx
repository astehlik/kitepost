import type { VNodeChild } from 'vue';
import { getLanguage, LANGUAGES, setLanguage, t, type Lang } from '../../i18n';
import { root } from '../lib/dom';
import { Icon } from '../components/Icon';
import { Logo } from '../components/Logo';
import { showPage } from '../page';

export interface ScreenOptions {
  title: () => string;
  /** An icon in place of the logo. */
  badge?: string;
  wide?: boolean;
  /** The element to focus once the screen is shown. */
  focus?: string;
  /** Where the screen stands in a sequence of steps, shown above the title. */
  legend?: () => string;
}

/** Replaces the page with an onboarding card; changing the language redraws it and keeps what was typed. */
export function screen(o: ScreenOptions, body: () => VNodeChild) {
  void showPage({
    render: () => {
      return (
        <main class="onboarding">
          <div class={o.wide ? 'card wide' : 'card'}>
            <div class="card-head">
              {o.badge ? (
                <span class="way-icon">
                  <Icon d={o.badge} />
                </span>
              ) : (
                <Logo class="card-logo" />
              )}
              <select
                class="card-lang"
                aria-label={t('language')}
                onChange={(ev: Event) => setLanguage((ev.target as HTMLSelectElement).value as Lang)}
              >
                {Object.entries(LANGUAGES).map(([code, name]) => (
                  <option value={code} selected={code === getLanguage()}>
                    {name}
                  </option>
                ))}
              </select>
            </div>
            {o.legend ? <p class="step-legend">{o.legend()}</p> : null}
            <h1>{o.title()}</h1>
            {body()}
          </div>
        </main>
      );
    },
  }).then(() =>
    root()
      .querySelector<HTMLElement>(o.focus ?? '[autofocus]')
      ?.focus(),
  );
}
