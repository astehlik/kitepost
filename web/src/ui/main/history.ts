import { watch } from 'vue';
import type { Main } from './state';

const ENTRY = { postmaenncheOpen: true };

/**
 * Keeps one history entry while a chat or view is open, so that the browser's back button, e.g. on
 * Android, does what the open screen's back button does instead of leaving the page.
 */
export function syncHistory(main: Main) {
  const { nav } = main;
  // After a reload the page may start on top of the entry the previous page pushed.
  let pushed = history.state?.postmaenncheOpen === true;
  let ownBack = false;

  const isOpen = () => !!nav.chat || !!nav.view;
  const push = () => {
    history.pushState(ENTRY, '');
    pushed = true;
  };

  const stop = watch(
    isOpen,
    open => {
      if (open && !pushed) {
        push();
      } else if (!open && pushed) {
        pushed = false;
        ownBack = true;
        history.back();
      }
    },
    { immediate: true },
  );

  const onPop = () => {
    if (ownBack) {
      ownBack = false;
      return;
    }
    if (history.state?.postmaenncheOpen === true) {
      // Forward onto an entry while nothing is open: step back off it again.
      if (isOpen()) {
        pushed = true;
      } else {
        ownBack = true;
        history.back();
      }
      return;
    }
    if (!pushed) return;
    pushed = false;
    // Removing the focused field fires no change event, so what was typed there would be lost.
    (document.activeElement as HTMLElement | null)?.blur();
    main.closeCurrent();
    // E.g. a contact's profile went back to its chat, which the next back press closes.
    if (isOpen()) push();
  };
  window.addEventListener('popstate', onPop);
  return () => {
    stop();
    window.removeEventListener('popstate', onPop);
  };
}
