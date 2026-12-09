import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateRawSync } from 'node:zlib';
import { defineConfig, type Plugin } from 'vite';
import { thirdPartyLicenses } from './licenses';
import type { WebxdcApp } from './src/dc/webxdc';
import { zipEntries, zipRead } from './src/dc/zip';

const jsxRuntime = fileURLToPath(new URL('./src/jsx/jsx-runtime.ts', import.meta.url));

/**
 * Writes sw.js, which keeps the files needed to start this build for offline use and caches assets
 * only if they have the hash of this build. It runs after subresourceIntegrity() changed index.html.
 */
function serviceWorker(): Plugin {
  return {
    name: 'postmaennche-service-worker',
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
        for (const name of Object.keys(bundle)) if (/postmaennche_core_bg-.*\.wasm$/.test(name)) files.add(name);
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
    name: 'postmaennche-wasm-integrity',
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
    name: 'postmaennche-sri',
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

const WEBXDC = fileURLToPath(new URL('./webxdc/', import.meta.url));
const INLINE_HANDLER = /\son[a-z]+\s*=\s*(?:"([^"]*)"|'([^']*)')/gi;
const WEBXDC_TYPES: Record<string, string> = {
  html: 'text/html; charset=utf-8',
  js: 'text/javascript',
  css: 'text/css',
  png: 'image/png',
  jpg: 'image/jpeg',
  svg: 'image/svg+xml',
  json: 'application/json',
  xdc: 'application/webxdc+zip',
};

type Shipped = { app: WebxdcApp; xdc: Buffer; files: Map<string, Uint8Array> };

/** The apps of webxdc/apps.json with their files; an archive that differs from its pinned hash fails the build. */
async function shippedApps(): Promise<Shipped[]> {
  const catalog = JSON.parse(readFileSync(join(WEBXDC, 'apps.json'), 'utf8')) as { file: string; sha256: string }[];
  const shim = readFileSync(join(WEBXDC, 'webxdc.js'));
  const sha256 = (data: Uint8Array) => createHash('sha256').update(data).digest('hex');
  return Promise.all(
    catalog.map(async ({ file, sha256: pinned }) => {
      const xdc = readFileSync(join(WEBXDC, file));
      if (sha256(xdc) !== pinned) throw new Error(`webxdc/${file} does not have the SHA-256 in apps.json`);
      const files = new Map<string, Uint8Array>();
      for (const entry of zipEntries(xdc)) {
        if (!/^[\w.-]+(\/[\w.-]+)*$/.test(entry.name) || entry.name.split('/').includes('..'))
          throw new Error(`webxdc/${file}: unexpected path ${entry.name}`);
        files.set(entry.name, await zipRead(xdc, entry, async (d, max) => inflateRawSync(d, { maxOutputLength: max })));
      }
      const dir = `webxdc/${file.replace(/\.xdc$/, '')}/`;
      const manifest = new TextDecoder().decode(files.get('manifest.toml'));
      const icon = ['icon.png', 'icon.jpg'].find(name => files.has(name));
      const app: WebxdcApp = {
        dir,
        name: /^name\s*=\s*"([^"]+)"/m.exec(manifest)?.[1] ?? file,
        xdc: `webxdc/${file}`,
        integrity: sri(xdc),
        icon: icon && dir + icon,
        files: [...files].map(([name, data]) => [name, data.length, sha256(data)]),
      };
      // Like Delta Chat, Postmännche provides webxdc.js itself.
      files.set('webxdc.js', shim);
      return { app, xdc, files };
    }),
  );
}

/**
 * The CSP of the shipped apps: their own files and the inline code they contain run, nothing else,
 * so markup that peers smuggle into an app cannot run code. `sandbox` gives them an opaque origin.
 */
function webxdcCsp(apps: Shipped[]): string {
  const hashes = new Set<string>();
  for (const { app, files } of apps)
    for (const [name, data] of files) {
      if (!/\.(html?|m?js)$/.test(name)) continue;
      const text = new TextDecoder().decode(data).replace(/\r\n?/g, '\n');
      if (/\.html?$/.test(name)) for (const [, script] of text.matchAll(INLINE_SCRIPT)) hashes.add(sri(script ?? ''));
      for (const [, double, single] of text.matchAll(INLINE_HANDLER)) {
        const handler = double ?? single ?? '';
        // The browser hashes the decoded attribute value.
        if (handler.includes('&')) throw new Error(`${app.dir}${name}: handler with a character reference`);
        hashes.add(sri(handler));
      }
    }
  return [
    "default-src 'none'",
    `script-src 'self' 'unsafe-hashes' ${[...hashes].map(h => `'${h}'`).join(' ')}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    "media-src 'self' data: blob:",
    "form-action 'none'",
    "base-uri 'none'",
    "frame-ancestors 'self'",
    'sandbox allow-scripts',
  ].join('; ');
}

/** Unpacks the shipped webxdc apps into `webxdc/` and lists them in `virtual:webxdc-apps`. */
function webxdcApps(): Plugin<{ csp(): Promise<string> }> {
  const id = 'virtual:webxdc-apps';
  let loaded: Promise<Shipped[]> | undefined;
  const apps = () => (loaded ??= shippedApps());
  return {
    name: 'postmaennche-webxdc',
    api: { csp: async () => webxdcCsp(await apps()) },
    resolveId: source => (source === id ? `\0${id}` : undefined),
    async load(resolved) {
      if (resolved !== `\0${id}`) return;
      this.addWatchFile(join(WEBXDC, 'apps.json'));
      return `export default ${JSON.stringify((await apps()).map(a => a.app))};`;
    },
    async writeBundle(options) {
      const out = options.dir ?? '';
      for (const { app, xdc, files } of await apps()) {
        for (const [name, data] of files) {
          mkdirSync(dirname(join(out, app.dir, name)), { recursive: true });
          writeFileSync(join(out, app.dir, name), data);
        }
        writeFileSync(join(out, app.xdc), xdc);
      }
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const path = decodeURIComponent((req.url ?? '').split('?')[0] ?? '');
        void apps().then(list => {
          const xdc = list.find(a => path === `/${a.app.xdc}`);
          const app = list.find(a => path.startsWith(`/${a.app.dir}`));
          const data = xdc ? xdc.xdc : app?.files.get(path.slice(app.app.dir.length + 1));
          if (!data) return next();
          res.setHeader('Content-Type', WEBXDC_TYPES[path.split('.').pop() ?? ''] ?? 'application/octet-stream');
          res.setHeader('Content-Security-Policy', webxdcCsp(list));
          res.end(data);
        }, next);
      });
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
function buildInfo(webxdc: ReturnType<typeof webxdcApps>): Plugin {
  let outDir = '';
  let written = false;
  return {
    name: 'postmaennche-build-info',
    apply: 'build',
    configResolved(config) {
      outDir = config.build.outDir;
    },
    writeBundle() {
      written = true;
    },
    // Rolldown also calls it after a failed build, without the error; reading dist then hides it.
    async closeBundle() {
      if (!written) return;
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
      const commit = process.env.POSTMAENNCHE_COMMIT || git('rev-parse', 'HEAD');
      const modified = !process.env.POSTMAENNCHE_COMMIT && git('status', '--porcelain', '--untracked-files=no') !== '';
      const repository = process.env.POSTMAENNCHE_REPOSITORY || undefined;
      // The CSP allows the inline scripts (import map, start error) by these hashes.
      const html = readFileSync(join(outDir, 'index.html'), 'utf8');
      const inlineScriptHashes = [...html.matchAll(INLINE_SCRIPT)].map(([, script]) => sri(script ?? ''));
      // The servers send it for the files below webxdc/.
      const webxdcCsp = await webxdc.api!.csp();
      const info = { commit, modified, repository, digest, inlineScriptHashes, webxdcCsp, files };
      writeFileSync(join(outDir, 'build.json'), JSON.stringify(info, null, 2) + '\n');
    },
  };
}

const webxdc = webxdcApps();

export default defineConfig(({ mode }) => ({
  // Both write in writeBundle: serviceWorker() reads the index.html that subresourceIntegrity() wrote.
  plugins: [wasmIntegrity(), webxdc, thirdPartyLicenses(), subresourceIntegrity(), serviceWorker(), buildInfo(webxdc)],
  base: './',
  // Vue's runtime-only build: templates are JSX compiled ahead of time, so the CSP needs no 'unsafe-eval'.
  define: {
    __VUE_OPTIONS_API__: 'false',
    __VUE_PROD_DEVTOOLS__: 'false',
    __VUE_PROD_HYDRATION_MISMATCH_DETAILS__: 'false',
  },
  // tsc checks JSX against Vue's types; the bundle uses our runtime, which passes children as slots.
  oxc: { jsx: { runtime: 'automatic', importSource: 'postmaennche-jsx' } },
  resolve: {
    alias: {
      'postmaennche-jsx/jsx-runtime': jsxRuntime,
      'postmaennche-jsx/jsx-dev-runtime': jsxRuntime,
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
