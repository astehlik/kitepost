import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';

const jsxRuntime = fileURLToPath(new URL('./src/jsx/jsx-runtime.ts', import.meta.url));

/**
 * Writes sw.js, which keeps the files needed to start this build for offline use and caches assets
 * only if they have the hash of this build. It runs after subresourceIntegrity() changed index.html.
 */
function serviceWorker(): Plugin {
  return {
    name: 'kitepost-service-worker',
    apply: 'build',
    writeBundle: {
      sequential: true,
      handler(options, bundle) {
        const dir = options.dir ?? '';
        const files = new Set(['index.html', 'icon.svg']);
        const add = (name: string) => {
          if (files.has(name)) return;
          files.add(name);
          const chunk = bundle[name];
          if (chunk?.type !== 'chunk') return;
          chunk.imports.forEach(add);
          chunk.viteMetadata?.importedCss.forEach(f => files.add(f));
          // The other WebAssembly modules are only loaded for backups and transfers.
          chunk.viteMetadata?.importedAssets.forEach(f => f.endsWith('.wasm') || files.add(f));
        };
        for (const chunk of Object.values(bundle))
          if (chunk.type === 'chunk' && chunk.isEntry && chunk.name === 'index') add(chunk.fileName);
        for (const name of Object.keys(bundle)) if (/kitepost_core_bg-.*\.wasm$/.test(name)) files.add(name);
        const list = [...files].sort();
        const hashes = Object.fromEntries(
          Object.keys(bundle)
            .filter(name => name.startsWith('assets/'))
            .sort()
            .map(name => [name, sri(readFileSync(join(dir, name)))]),
        );
        const build = createHash('sha256')
          .update(list.join('\n'))
          .update(readFileSync(join(dir, 'index.html')))
          .digest('hex')
          .slice(0, 16);
        const template = readFileSync(new URL('./sw.js', import.meta.url), 'utf8');
        const source = template
          .replace('__BUILD__', build)
          .replace('__PRECACHE__', JSON.stringify(list))
          .replace('__HASHES__', JSON.stringify(hashes));
        writeFileSync(join(dir, 'sw.js'), source);
      },
    },
  };
}

const sri = (data: string | Uint8Array) => `sha256-${createHash('sha256').update(data).digest('base64')}`;
const INLINE_SCRIPT = /<script(?![^>]*\ssrc=)[^>]*>(.*?)<\/script>/gs;

/** `virtual:wasm-integrity`: the SRI hashes of the WebAssembly files, which the build copies unchanged. */
function wasmIntegrity(): Plugin {
  const id = 'virtual:wasm-integrity';
  const dir = fileURLToPath(new URL('./src/wasm/', import.meta.url));
  return {
    name: 'kitepost-wasm-integrity',
    resolveId: source => (source === id ? `\0${id}` : undefined),
    load(resolved) {
      if (resolved !== `\0${id}`) return;
      const hashes: Record<string, string> = {};
      for (const name of readdirSync(dir).filter(name => name.endsWith('.wasm'))) {
        this.addWatchFile(join(dir, name));
        hashes[name] = sri(readFileSync(join(dir, name)));
      }
      return `export default ${JSON.stringify(hashes)};`;
    },
  };
}

/**
 * Lets index.html fix every script and style that runs: its own tags get `integrity` attributes,
 * and an import map holds the hashes of all chunks for the imports between them. It works on the
 * written files, because Vite still changes chunks in `generateBundle`.
 */
function subresourceIntegrity(): Plugin {
  return {
    name: 'kitepost-sri',
    apply: 'build',
    writeBundle: {
      sequential: true,
      handler(options, bundle) {
        const dir = options.dir ?? '';
        const hashes = new Map<string, string>();
        for (const name of Object.keys(bundle))
          if (/\.(js|css)$/.test(name)) hashes.set(name, sri(readFileSync(join(dir, name))));
        const chunks = [...hashes].filter(([name]) => name.endsWith('.js')).map(([name, hash]) => [`./${name}`, hash]);
        const importmap = JSON.stringify({ integrity: Object.fromEntries(chunks) });
        const linked = new Set<string>();
        for (const name of Object.keys(bundle).filter(name => name.endsWith('.html'))) {
          const html = readFileSync(join(dir, name), 'utf8').replace(
            /\s(?:src|href)="\.\/([^"]+)"/g,
            (attr, path: string) => {
              const hash = hashes.get(path);
              if (!hash) return attr;
              linked.add(path);
              return `${attr} integrity="${hash}"`;
            },
          );
          writeFileSync(
            join(dir, name),
            html.replace('<head>', `<head>\n    <script type="importmap">${importmap}</script>`),
          );
        }
        // Styles loaded later would not be covered by the import map.
        for (const name of hashes.keys())
          if (name.endsWith('.css') && !linked.has(name)) this.error(`${name} is not linked from an HTML file`);
      },
    },
  };
}

function git(...args: string[]): string {
  try {
    return execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return '';
  }
}

/**
 * Writes build.json: the commit, the SHA-256 of every file and the digest, which is the SHA-256 of
 * those hashes in `sha256sum` format, sorted by path. `scripts/verify-build.py` checks it.
 */
function buildInfo(): Plugin {
  let outDir = '';
  return {
    name: 'kitepost-build-info',
    apply: 'build',
    configResolved(config) {
      outDir = config.build.outDir;
    },
    closeBundle() {
      const sha256 = (data: Buffer | string) => createHash('sha256').update(data).digest('hex');
      const files: Record<string, string> = {};
      const paths = readdirSync(outDir, { recursive: true, withFileTypes: true })
        .filter(e => e.isFile())
        .map(e => relative(outDir, join(e.parentPath, e.name)).split(sep).join('/'))
        .filter(path => path !== 'build.json')
        .sort();
      for (const path of paths) files[path] = sha256(readFileSync(join(outDir, path)));
      const digest = sha256(paths.map(path => `${files[path]}  ${path}\n`).join(''));
      // Docker builds have no .git; CI passes the commit and the repository URL as build arguments.
      const commit = process.env.KITEPOST_COMMIT || git('rev-parse', 'HEAD');
      const modified = !process.env.KITEPOST_COMMIT && git('status', '--porcelain', '--untracked-files=no') !== '';
      const repository = process.env.KITEPOST_REPOSITORY || undefined;
      // The CSP allows the inline scripts (import map, start error) by these hashes.
      const html = readFileSync(join(outDir, 'index.html'), 'utf8');
      const inlineScriptHashes = [...html.matchAll(INLINE_SCRIPT)].map(([, script]) => sri(script ?? ''));
      const info = { commit, modified, repository, digest, inlineScriptHashes, files };
      writeFileSync(join(outDir, 'build.json'), JSON.stringify(info, null, 2) + '\n');
    },
  };
}

export default defineConfig(({ mode }) => ({
  // Both write in writeBundle: serviceWorker() reads the index.html that subresourceIntegrity() wrote.
  plugins: [wasmIntegrity(), subresourceIntegrity(), serviceWorker(), buildInfo()],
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
