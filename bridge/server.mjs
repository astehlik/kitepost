// WebSocket -> TCP bridge for the Postmännche web client.
// TLS is terminated in the browser, so this process only relays ciphertext.

import { createServer } from 'node:http';
import { connect } from 'node:net';
import { lookup } from 'node:dns/promises';
import { isIP, BlockList } from 'node:net';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize, resolve } from 'node:path';
import { WebSocket, WebSocketServer } from 'ws';
// Before the settings below: reads the arguments of a bridge on the user's computer into the environment.
import { LOCAL, fail } from './local.mjs';

/** Raised when clients need something an older bridge lacks; they ask for a newer one then. */
const API = 2;

const PORT = Number(process.env.PORT ?? 8080);
const HOST = process.env.HOST ?? '127.0.0.1';
const STATIC_DIR =
  process.env.STATIC_DIR === ''
    ? ''
    : resolve(process.env.STATIC_DIR ?? new URL('../web/dist', import.meta.url).pathname);
const TRUST_PROXY = process.env.TRUST_PROXY === '1';
// Like docker/app/16-local-bridge.envsh.
const LOCAL_BRIDGE_SRC = 'ws://127.0.0.1:* http://127.0.0.1:* ws://localhost:* http://localhost:*';
// Like the app image's config.json, for running the client from the bridge in development.
const APP_CONFIG = ['DEFAULT_RELAY', 'HANDOFF_URL', 'SIGNUP', 'LOCAL_BRIDGE'].some(k => process.env[k] !== undefined)
  ? JSON.stringify({
      defaultRelay: process.env.DEFAULT_RELAY ?? '',
      handoffUrl: process.env.HANDOFF_URL ?? '',
      signup: process.env.SIGNUP ?? 'open',
      localBridge: process.env.LOCAL_BRIDGE === '1',
    })
  : '';
const ALLOWED_PORTS = new Set((process.env.ALLOWED_PORTS ?? '993,465').split(',').map(Number));
const ALLOWED_HOSTS = (process.env.ALLOWED_HOSTS ?? '')
  .split(',')
  .map(s => s.trim().toLowerCase())
  .filter(Boolean);
const ALLOWED_ORIGINS = (process.env.ALLOWED_ORIGINS ?? '')
  .split(',')
  .map(s => s.trim())
  .filter(Boolean);
const MAX_CONNECTIONS_PER_IP = Number(process.env.MAX_CONNECTIONS_PER_IP ?? 16);
const MAX_BUFFERED = 8 * 1024 * 1024;
// Operator-defined name=ip pairs; these may point at private addresses, e.g. a relay on the same host.
const HOST_MAP = new Map(
  (process.env.HOST_MAP ?? '')
    .split(',')
    .map(s => s.trim())
    .filter(Boolean)
    .map(pair => pair.split('=').map(s => s.trim().toLowerCase())),
);

const blocked = new BlockList();
for (const [net, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
])
  blocked.addSubnet(net, prefix, 'ipv4');
for (const [net, prefix] of [
  ['::', 128],
  ['::1', 128],
  ['64:ff9b::', 96],
  ['100::', 64],
  ['2001:db8::', 32],
  ['fc00::', 7],
  ['fe80::', 10],
  ['ff00::', 8],
])
  blocked.addSubnet(net, prefix, 'ipv6');

function hostAllowed(host) {
  if (!/^[a-z0-9._-]{1,253}$/.test(host) || (isIP(host) && !HOST_MAP.has(host))) return false;
  if (ALLOWED_HOSTS.length === 0) return true;
  return ALLOWED_HOSTS.some(a => (a.startsWith('*.') ? host.endsWith(a.slice(1)) : host === a));
}

// Resolve once and connect only to checked addresses, so DNS rebinding cannot reach internal hosts.
// BlockList matches IPv4 rules against IPv4-mapped IPv6 too, so those must not be listed as an
// IPv6 range (it would block every IPv4 address); mapped addresses are checked as IPv4 instead.
function isBlocked(address, family) {
  const mapped = family === 6 && /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address);
  if (mapped) return blocked.check(mapped[1], 'ipv4');
  return blocked.check(address, family === 6 ? 'ipv6' : 'ipv4');
}

async function resolvePublic(host) {
  if (HOST_MAP.has(host)) return [HOST_MAP.get(host)];
  const addrs = await lookup(host, { all: true, verbatim: true });
  const ok = addrs.filter(a => !isBlocked(a.address, a.family)).map(a => a.address);
  if (!ok.length) throw new Error('no public address');
  return ok;
}

/** `lookup` for sockets that Node opens itself: only the addresses `resolvePublic()` allows. */
function publicLookup(hostname, options, callback) {
  resolvePublic(hostname.toLowerCase()).then(
    addrs => {
      const list = addrs.map(address => ({ address, family: isIP(address) }));
      if (options.all) callback(null, list);
      else callback(null, list[0].address, list[0].family);
    },
    e => callback(e),
  );
}

/**
 * The WebSocket of the iroh relay at `relayUrl` that a local bridge forwards to: port 443 only,
 * except for hosts in HOST_MAP. Undefined if the relay is not allowed.
 */
function irohRelayUrl(relayUrl) {
  let url;
  try {
    url = new URL(relayUrl);
  } catch {
    return undefined;
  }
  const host = url.hostname.toLowerCase();
  if (!hostAllowed(host)) return undefined;
  const fixed = url.protocol === 'https:' && url.port === '';
  if (!fixed && !(HOST_MAP.has(host) && url.protocol === 'http:')) return undefined;
  return `${url.protocol === 'https:' ? 'wss' : 'ws'}://${url.host}/relay`;
}

// Tries each address in turn, e.g. falling back to IPv4 where IPv6 is unreachable.
function connectFirst(addresses, port) {
  return new Promise((resolve, reject) => {
    const attempt = i => {
      if (i >= addresses.length) return reject(new Error('connect failed'));
      const sock = connect({ host: addresses[i], port, timeout: 10_000 });
      const fail = () => {
        sock.destroy();
        attempt(i + 1);
      };
      sock.once('error', fail);
      sock.once('timeout', fail);
      sock.once('connect', () => {
        sock.removeListener('error', fail);
        sock.removeListener('timeout', fail);
        sock.setTimeout(30 * 60 * 1000);
        resolve(sock);
      });
    };
    attempt(0);
  });
}

const csp = (scriptHashes = '') =>
  [
    "default-src 'self'",
    `script-src 'self' 'wasm-unsafe-eval'${scriptHashes}`,
    "style-src 'self'",
    "img-src 'self' blob: data:",
    "media-src 'self' blob:",
    `connect-src 'self' ${process.env.CONNECT_SRC ?? ''} ${process.env.LOCAL_BRIDGE === '1' ? LOCAL_BRIDGE_SRC : ''}`
      .replace(/\s+/g, ' ')
      .trim(),
    "worker-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
  ].join('; ');

const SECURITY_HEADERS = {
  'Content-Security-Policy': csp(),
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Permissions-Policy': 'camera=(self), microphone=(self), geolocation=()',
};

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.wasm': 'application/wasm',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.json': 'application/json',
  '.txt': 'text/plain; charset=utf-8',
  '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json',
  '.jpg': 'image/jpeg',
  '.xdc': 'application/webxdc+zip',
};

async function buildInfo() {
  try {
    return JSON.parse(await readFile(join(STATIC_DIR, 'build.json'), 'utf8'));
  } catch {
    return {};
  }
}

/** The CSP sources that allow the inline scripts of the served build (see build.json). */
async function inlineScriptHashes() {
  const { inlineScriptHashes = [] } = await buildInfo();
  return inlineScriptHashes.map(hash => ` '${hash}'`).join('');
}

/** Like the app image: the webxdc apps get their own CSP and run in frames with an opaque origin. */
async function webxdcHeaders() {
  return {
    'Content-Security-Policy': (await buildInfo()).webxdcCsp ?? "default-src 'none'; sandbox",
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'Cross-Origin-Resource-Policy': 'cross-origin',
  };
}

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://x');
    if (url.pathname.endsWith('/healthz')) {
      res.writeHead(200, { 'Content-Type': 'text/plain', ...SECURITY_HEADERS });
      res.end('ok');
      return;
    }
    if (url.pathname.endsWith('/policy')) {
      const origin = req.headers.origin ?? '';
      res.writeHead(200, {
        'Content-Type': 'application/json',
        'Cache-Control': 'no-store',
        ...SECURITY_HEADERS,
        ...(ALLOWED_ORIGINS.includes(origin) ? { 'Access-Control-Allow-Origin': origin, Vary: 'Origin' } : {}),
      });
      res.end(JSON.stringify({ hosts: ALLOWED_HOSTS, api: API }));
      return;
    }
    if (!STATIC_DIR) throw new Error('static serving disabled');
    if (APP_CONFIG && url.pathname.endsWith('/config.json')) {
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...SECURITY_HEADERS });
      res.end(APP_CONFIG);
      return;
    }
    let path = normalize(decodeURIComponent(url.pathname));
    if (path.endsWith('/')) path += 'index.html';
    const file = join(STATIC_DIR, path);
    if (!file.startsWith(STATIC_DIR + '/')) throw new Error('bad path');
    const info = await stat(file);
    if (!info.isFile()) throw new Error('not a file');
    const type = { 'Content-Type': MIME[extname(file)] ?? 'application/octet-stream' };
    const headers = path.startsWith('/webxdc/')
      ? { ...type, ...(await webxdcHeaders()) }
      : { ...type, ...SECURITY_HEADERS };
    if (extname(file) === '.html' && !path.startsWith('/webxdc/'))
      headers['Content-Security-Policy'] = csp(await inlineScriptHashes());
    res.writeHead(200, headers);
    res.end(await readFile(file));
  } catch {
    res.writeHead(404, SECURITY_HEADERS);
    res.end('not found');
  }
});

const perIp = new Map();
const wss = new WebSocketServer({ noServer: true, maxPayload: 1024 * 1024 });

server.on('upgrade', (req, socket, head) => {
  const url = new URL(req.url, 'http://x');
  const origin = req.headers.origin ?? '';
  const host = TRUST_PROXY ? (req.headers['x-forwarded-host'] ?? req.headers.host) : req.headers.host;
  // A local bridge serves no pages of its own; matching the Host header would let DNS rebinding in.
  const sameOrigin = !LOCAL && (origin === `http://${host}` || origin === `https://${host}`);
  if (!(sameOrigin || ALLOWED_ORIGINS.includes(origin))) {
    if (LOCAL) console.warn(`Refused ${origin || 'a client without origin'}: start the bridge with --origin ${origin}`);
    socket.destroy();
    return;
  }
  wss.handleUpgrade(req, socket, head, ws =>
    // Only a bridge on the user's computer forwards to iroh relays; on a server the CSP's CONNECT_SRC allows them.
    LOCAL && url.pathname.endsWith('/relay') ? iroh(ws, req, url) : relay(ws, req, url),
  );
});

/** Counts the connection against the client's limit; undefined once it is reached. */
function admit(req) {
  // The proxy appends the address it saw, so the rightmost entry is the trustworthy one.
  const forwarded = TRUST_PROXY
    ? String(req.headers['x-forwarded-for'] ?? '')
        .split(',')
        .pop()
        ?.trim()
    : '';
  const ip = forwarded || req.socket.remoteAddress;
  const count = perIp.get(ip) ?? 0;
  if (count >= MAX_CONNECTIONS_PER_IP) return undefined;
  perIp.set(ip, count + 1);
  return () => {
    const n = (perIp.get(ip) ?? 1) - 1;
    if (n > 0) perIp.set(ip, n);
    else perIp.delete(ip);
  };
}

/** Forwards the messages of an iroh relay connection, for relays the page's CSP refuses. */
function iroh(ws, req, url) {
  const target = irohRelayUrl(url.searchParams.get('url') ?? '');
  if (!target) return ws.close(1008, 'not allowed');
  const release = admit(req);
  if (!release) return ws.close(1013, 'too many connections');
  const upstream = new WebSocket(target, { lookup: publicLookup, maxPayload: 1024 * 1024, perMessageDeflate: false });
  const pending = [];
  let pendingBytes = 0;
  const pipe = (from, to) =>
    from.on('message', (data, isBinary) => {
      if (to.bufferedAmount > MAX_BUFFERED) from.pause();
      to.send(data, { binary: isBinary }, () => {
        if (to.bufferedAmount < MAX_BUFFERED) from.resume();
      });
    });
  ws.on('message', (data, isBinary) => {
    if (upstream.readyState !== WebSocket.CONNECTING) return;
    pendingBytes += data.length;
    if (pendingBytes > MAX_BUFFERED) return ws.close(1009, 'too much data before connect');
    pending.push([data, isBinary]);
  });
  upstream.on('open', () => {
    for (const [data, binary] of pending) upstream.send(data, { binary });
    pending.length = 0;
    pipe(ws, upstream);
    pipe(upstream, ws);
  });
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    release();
    upstream.terminate();
    ws.close();
  };
  upstream.on('close', close);
  upstream.on('error', () => {
    ws.close(1011, 'relay error');
    close();
  });
  ws.on('close', close);
  ws.on('error', close);
}

async function relay(ws, req, url) {
  const host = (url.searchParams.get('host') ?? '').toLowerCase();
  const port = Number(url.searchParams.get('port'));
  if (!ALLOWED_PORTS.has(port) || !hostAllowed(host)) {
    ws.close(1008, 'not allowed');
    return;
  }
  const release = admit(req);
  if (!release) {
    ws.close(1013, 'too many connections');
    return;
  }

  // Handlers must exist before the first await, or data sent right after the
  // WebSocket opens (the TLS ClientHello) is dropped while DNS resolves.
  let tcp;
  let wsClosed = false;
  let pendingBytes = 0;
  const pending = [];
  ws.on('message', (data, isBinary) => {
    if (!isBinary) return ws.close(1003, 'binary only');
    if (tcp && !tcp.connecting) return tcp.write(data);
    pendingBytes += data.length;
    if (pendingBytes > MAX_BUFFERED) return ws.close(1009, 'too much data before connect');
    pending.push(data);
  });
  ws.on('close', () => {
    wsClosed = true;
    tcp?.destroy();
  });
  ws.on('error', () => tcp?.destroy());

  let sock;
  try {
    sock = await connectFirst(await resolvePublic(host), port);
  } catch {
    release();
    ws.close(1011, 'connect failed');
    return;
  }
  if (wsClosed) {
    sock.destroy();
    release();
    return;
  }

  tcp = sock;
  for (const chunk of pending) tcp.write(chunk);
  pending.length = 0;
  tcp.on('data', data => {
    if (ws.bufferedAmount > MAX_BUFFERED) tcp.pause();
    ws.send(data, () => {
      if (ws.bufferedAmount < MAX_BUFFERED) tcp.resume();
    });
  });
  tcp.on('timeout', () => tcp.destroy());
  tcp.on('close', () => {
    release();
    ws.close();
  });
  tcp.on('error', () => ws.close(1011, 'tcp error'));
}

server.on('error', e => {
  void fail(e.code === 'EADDRINUSE' ? `Port ${PORT} is in use. Is the bridge already running?` : e.message);
});
server.listen(PORT, HOST, () => {
  if (LOCAL)
    console.log(
      `Postmännche bridge for ${ALLOWED_ORIGINS.join(', ')} is running on ws://${HOST}:${PORT}/\nKeep it running while you use Postmännche; stop it with Ctrl+C.`,
    );
  else
    console.log(
      `postmaennche bridge listening on http://${HOST}:${PORT}${STATIC_DIR ? ` (static: ${STATIC_DIR})` : ''}`,
    );
});

// As PID 1 in a container, Node ignores SIGTERM without a handler and is killed after the stop timeout.
for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => process.exit(0));
