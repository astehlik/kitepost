import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const jsxRuntime = fileURLToPath(new URL('./src/jsx/jsx-runtime.ts', import.meta.url));

export default defineConfig(({ mode }) => ({
  base: './',
  // Vue's runtime-only build: templates are JSX compiled ahead of time, so the CSP needs no 'unsafe-eval'.
  define: {
    __VUE_OPTIONS_API__: 'false',
    __VUE_PROD_DEVTOOLS__: 'false',
    __VUE_PROD_HYDRATION_MISMATCH_DETAILS__: 'false',
  },
  // tsc checks JSX against Vue's types; the bundle uses our runtime, which passes children as slots.
  oxc: { jsx: { runtime: 'automatic', importSource: 'kitepost-jsx' } },
  resolve: {
    alias: {
      'kitepost-jsx/jsx-runtime': jsxRuntime,
      'kitepost-jsx/jsx-dev-runtime': jsxRuntime,
    },
  },
  server: {
    proxy: {
      '/bridge': { target: 'ws://127.0.0.1:8080', ws: true },
    },
  },
  build: {
    target: 'es2022',
    assetsInlineLimit: 0,
    // bench.html fills a profile for e2e/test_bench.py; normal builds leave it out.
    rollupOptions: mode === 'bench' ? { input: { index: 'index.html', bench: 'bench.html' } } : undefined,
  },
}));
