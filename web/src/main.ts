import './rename';
import './style.css';
import { initCore } from './wasm';
import { boot } from './ui/onboarding/boot';
import { watchForUpdates } from './ui/update';

watchForUpdates();
if (import.meta.env.PROD && 'serviceWorker' in navigator)
  navigator.serviceWorker.register('./sw.js').catch(e => console.warn('service worker', e));
// Only needed once the profile is open, so the first screen does not wait for its download.
initCore().catch(() => {});
await boot();
