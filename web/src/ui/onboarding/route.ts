/** The setup step in the URL, so a reload or the browser's back button keeps it. */
export function setupStep() {
  return /^#setup=(\w+)$/.exec(location.hash)?.[1];
}

export function showStepInUrl(step?: string, state: unknown = null, replace = false) {
  const url = location.pathname + location.search + (step ? `#setup=${step}` : '');
  if (replace) history.replaceState(state, '', url);
  else if (setupStep() !== step) history.pushState(state, '', url);
}

export const leaveSetupUrl = () => history.replaceState(null, '', location.pathname + location.search);
