import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  // Vue's runtime-only build: templates are JSX compiled ahead of time, so the CSP needs no 'unsafe-eval'.
  define: {
    __VUE_OPTIONS_API__: 'false',
    __VUE_PROD_DEVTOOLS__: 'false',
    __VUE_PROD_HYDRATION_MISMATCH_DETAILS__: 'false',
  },
  oxc: { jsx: { runtime: 'automatic', importSource: 'vue' } },
  server: {
    proxy: {
      '/bridge': { target: 'ws://127.0.0.1:8080', ws: true },
    },
  },
  build: {
    target: 'es2022',
    assetsInlineLimit: 0,
  },
});
