import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';

const jsxRuntime = fileURLToPath(new URL('./src/jsx/jsx-runtime.ts', import.meta.url));

/** Emits sw.js, which keeps the files needed to start this build for offline use. */
function serviceWorker(): Plugin {
  return {
    name: 'kitepost-service-worker',
    apply: 'build',
    enforce: 'post',
    generateBundle(_, bundle) {
      const files = new Set(['index.html', 'icon.svg']);
      const add = (name: string) => {
        if (files.has(name)) return;
        files.add(name);
        const chunk = bundle[name];
        if (chunk?.type !== 'chunk') return;
        chunk.imports.forEach(add);
        chunk.viteMetadata?.importedCss.forEach(f => files.add(f));
        chunk.viteMetadata?.importedAssets.forEach(f => files.add(f));
      };
      for (const chunk of Object.values(bundle))
        if (chunk.type === 'chunk' && chunk.isEntry && chunk.name === 'index') add(chunk.fileName);
      for (const name of Object.keys(bundle)) if (/kitepost_core_bg-.*\.wasm$/.test(name)) files.add(name);
      const list = [...files].sort();
      const html = bundle['index.html'];
      const build = createHash('sha256')
        .update(list.join('\n'))
        .update(html?.type === 'asset' ? html.source : '')
        .digest('hex')
        .slice(0, 16);
      const template = readFileSync(new URL('./sw.js', import.meta.url), 'utf8');
      this.emitFile({
        type: 'asset',
        fileName: 'sw.js',
        source: template.replace('__BUILD__', build).replace('__PRECACHE__', JSON.stringify(list)),
      });
    },
  };
}

export default defineConfig(({ mode }) => ({
  plugins: [serviceWorker()],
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
