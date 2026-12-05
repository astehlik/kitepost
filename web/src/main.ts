import './style.css';
import { initCore } from './wasm';
import { boot } from './ui/onboarding/boot';
import { watchForUpdates } from './ui/update';

watchForUpdates();
// Only needed once the profile is open, so the first screen does not wait for its download.
initCore().catch(() => {});
await boot();
