import './style.css';
import { initCore } from './wasm';
import { boot } from './ui/onboarding';
import { watchForUpdates } from './ui/update';

watchForUpdates();
await initCore();
await boot();
