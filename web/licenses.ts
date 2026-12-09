import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import type { Plugin } from 'vite';

interface Component {
  name: string;
  version: string;
  license: string;
  source: string;
  /** Licence and notice files; empty if the package ships none. */
  texts: string[];
}

const WEB = import.meta.dirname;
const WASM_LICENSES = join(WEB, 'src/wasm/licenses');
const NOTICE_FILE = /^(licen[cs]e|copying|copyright|notice|unlicense)/i;
const RULE = '='.repeat(80);

const normalize = (text: string) =>
  text
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+$/gm, '')
    .trim();

/** The licence texts for an SPDX expression, from `licenses/`, for packages that ship none. */
function genericTexts(expression: string, name: string): string[] {
  const ids = expression
    .split(/\s+(?:OR|AND|WITH)\s+|[()/]/)
    .map(id => id.trim())
    .filter(Boolean);
  if (!ids.length) throw new Error(`${name} has neither a licence file nor a licence id`);
  return ids.map(id => {
    const file = join(WEB, 'licenses', `${id}.txt`);
    if (!existsSync(file)) throw new Error(`${name} ships no licence file: add licenses/${id}.txt`);
    return readFileSync(file, 'utf8');
  });
}

function noticeFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true })
    .filter(f => f.isFile() && NOTICE_FILE.test(f.name))
    .map(f => f.name)
    .sort()
    .map(f => readFileSync(join(dir, f), 'utf8'));
}

/** The directory of an installed package, resolved like an import from `from`. */
function packageDir(name: string, from: string): string {
  let dir = dirname(createRequire(join(from, 'package.json')).resolve(name));
  while (!existsSync(join(dir, 'package.json')) || !dir.endsWith(`/node_modules/${name}`)) {
    if (dir === dirname(dir)) throw new Error(`cannot find the package directory of ${name}`);
    dir = dirname(dir);
  }
  return dir;
}

/** Vite's helpers and Rolldown's runtime, which the bundle contains as virtual modules. */
function toolPackage(id: string): string | undefined {
  const vite = packageDir('vite', WEB);
  if (id.startsWith('\0vite/')) return vite;
  if (id.startsWith('\0rolldown/')) return packageDir('rolldown', vite);
}

/** The npm package of a bundled module, e.g. `@vue/shared` for `…/node_modules/@vue/shared/dist/x.js`. */
function npmPackage(id: string): string | undefined {
  const tool = toolPackage(id);
  if (tool) return tool;
  const path = id.replace(/^\0/, '').split('?')[0] ?? '';
  const at = path.lastIndexOf('/node_modules/');
  if (at < 0) return;
  const parts = path.slice(at + '/node_modules/'.length).split('/');
  const name = parts[0]?.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0];
  return name && path.slice(0, at) + '/node_modules/' + name;
}

const sourceUrl = (url: string) =>
  url
    .replace(/^git\+/, '')
    .replace(/^git@([^:]+):/, 'https://$1/')
    .replace(/^github:/, 'https://github.com/')
    .replace(/\.git$/, '');

function npmComponent(dir: string): Component {
  const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as {
    name: string;
    version: string;
    license?: string | { type: string };
    repository?: string | { url: string };
    homepage?: string;
  };
  const license = typeof pkg.license === 'object' ? pkg.license.type : (pkg.license ?? '');
  const repository = typeof pkg.repository === 'object' ? pkg.repository.url : pkg.repository;
  const source = sourceUrl(repository ?? pkg.homepage ?? `https://www.npmjs.com/package/${pkg.name}`);
  return { name: pkg.name, version: pkg.version, license, source, texts: noticeFiles(dir) };
}

function crateComponents(): Component[] {
  return readFileSync(join(WASM_LICENSES, 'crates.tsv'), 'utf8')
    .split('\n')
    .filter(Boolean)
    .map(line => {
      const [name = '', version = '', license = '', repository = ''] = line.split('\t');
      // actions/upload-artifact drops the empty directories of crates without licence files.
      const dir = join(WASM_LICENSES, 'crates', `${name}-${version}`);
      const texts = existsSync(dir) ? noticeFiles(dir) : [];
      return { name, version, license, source: sourceUrl(repository || `https://crates.io/crates/${name}`), texts };
    });
}

/** COPYRIGHT-library.html of the toolchain as text. */
function rustStd(): Component {
  const html = readFileSync(join(WASM_LICENSES, 'rust-std.html'), 'utf8');
  const text = html
    .replace(/^[\s\S]*?<body>/, '')
    .replace(/<\/(p|li|h\d|div|pre|tr)>|<br\s*\/?>/g, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n)))
    .replace(/&amp;/g, '&')
    .replace(/[ \t]+$/gm, '')
    .replace(/\n{3,}/g, '\n\n');
  return {
    name: 'Rust standard library',
    version: '',
    license: 'Apache-2.0 OR MIT',
    source: 'https://github.com/rust-lang/rust',
    texts: [text],
  };
}

function webxdcComponents(): Component[] {
  const apps = JSON.parse(readFileSync(join(WEB, 'webxdc/apps.json'), 'utf8')) as {
    file: string;
    license: string;
    sourceCode: string;
  }[];
  return apps.map(app => ({
    name: app.file.replace(/-[^-]+\.xdc$/, ''),
    version: /-([^-]+)\.xdc$/.exec(app.file)?.[1] ?? '',
    license: app.license,
    source: app.sourceCode,
    texts: [],
  }));
}

function fontComponents(): Component[] {
  return [
    {
      name: 'Bricolage Grotesque',
      version: '1.001',
      license: 'OFL-1.1',
      source: 'https://github.com/ateliertriay/bricolage',
      texts: [readFileSync(join(WEB, 'src/fonts/OFL-BricolageGrotesque.txt'), 'utf8')],
    },
  ];
}

function render(sections: [title: string, components: Component[]][]): string {
  const label = (c: Component) => (c.version ? `${c.name} ${c.version}` : c.name);
  const width = Math.max(...sections.flatMap(([, list]) => list.map(c => label(c).length)));
  let out =
    'Third-party software in Postmännche\n\n' +
    'Postmännche is licensed under the Mozilla Public License 2.0. This web app contains the following\n' +
    'software by others, under the licences reproduced below.\n';
  // Identical texts appear once, with every component that ships them.
  const texts = new Map<string, { text: string; users: Set<string> }>();
  for (const [title, list] of sections) {
    out += `\n${title}\n\n`;
    for (const c of list) {
      out += `  ${label(c).padEnd(width)}  ${c.license}  ${c.source}\n`;
      const own = c.texts.map(normalize).filter(Boolean);
      for (const text of own.length ? own : genericTexts(c.license, c.name).map(normalize)) {
        // Copies that differ only in whitespace are the same text.
        const key = text.replace(/\s+/g, ' ');
        const group = texts.get(key) ?? { text, users: new Set<string>() };
        texts.set(key, group);
        group.users.add(label(c));
      }
    }
  }
  for (const { text, users } of texts.values()) out += `\n${RULE}\n${[...users].join(', ')}\n${RULE}\n\n${text}\n`;
  return out;
}

const byName = (a: Component, b: Component) =>
  a.name < b.name ? -1 : a.name > b.name ? 1 : a.version < b.version ? -1 : a.version > b.version ? 1 : 0;

/** Writes licenses.txt with the licence texts of all bundled npm packages, crates, webxdc apps and fonts. */
export function thirdPartyLicenses(): Plugin {
  return {
    name: 'postmaennche-licenses',
    apply: 'build',
    generateBundle(_, bundle) {
      if (!existsSync(WASM_LICENSES)) throw new Error('src/wasm/licenses is missing: run ./build-wasm.sh');
      const dirs = new Set<string>();
      for (const chunk of Object.values(bundle))
        if (chunk.type === 'chunk')
          for (const id of chunk.moduleIds) {
            const dir = npmPackage(id);
            if (dir) dirs.add(dir);
          }
      const npm = [...dirs].map(npmComponent).sort(byName);
      const rust = [rustStd(), ...crateComponents().sort(byName)];
      const source = render([
        ['JavaScript packages', npm],
        ['Rust crates in the WebAssembly', rust],
        ['Webxdc apps', webxdcComponents().sort(byName)],
        ['Fonts', fontComponents()],
      ]);
      this.emitFile({ type: 'asset', fileName: 'licenses.txt', source });
    },
  };
}
