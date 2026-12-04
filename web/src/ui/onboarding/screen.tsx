import { createApp, ref, type App, type Component, type VNodeChild } from 'vue';
import { getLanguage, LANGUAGES, setLanguage, t, type Lang } from '../../i18n';
import { root } from '../lib/dom';
import { Icon } from '../components/Icon';

let shown: App | undefined;
const language = ref(getLanguage());

export interface ScreenOptions {
  title: () => string;
  /** An icon in place of the logo. */
  badge?: string;
  wide?: boolean;
  back?: () => void;
  /** The element to focus once the screen is shown. */
  focus?: string;
}

/** Replaces the page with an onboarding card; changing the language redraws it and keeps what was typed. */
export function screen(o: ScreenOptions, body: () => VNodeChild) {
  showPage({
    render: () => {
      const lang = language.value;
      return <main class="onboarding">
        <div class={o.wide ? 'card wide' : 'card'}>
          {o.back ? <button type="button" class="link way-back" onClick={o.back}>{t('setup.back')}</button> : null}
          {o.badge ? <span class="way-icon"><Icon d={o.badge} /></span> : <img class="card-logo" src="./icon.svg" alt="" />}
          <h1>{o.title()}</h1>
          {body()}
          <div class="card-footer">
            <select aria-label={t('language')} onChange={(ev: Event) => {
              setLanguage((ev.target as HTMLSelectElement).value as Lang);
              language.value = getLanguage();
            }}>
              {Object.entries(LANGUAGES).map(([code, name]) => <option value={code} selected={code === lang}>{name}</option>)}
            </select>
          </div>
        </div>
      </main>;
    },
  });
  root().querySelector<HTMLElement>(o.focus ?? '[autofocus]')?.focus();
}

/** Replaces the page, an onboarding screen or the main view, with `component`. */
export function showPage(component: Component) {
  shown?.unmount();
  shown = createApp(component);
  shown.mount(root());
}
