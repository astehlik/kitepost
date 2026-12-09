# Development

## Layout

| Path             | Content                                                                 |
| ---------------- | ----------------------------------------------------------------------- |
| `core/`          | Rust → WebAssembly: keys, OpenPGP, message parsing and rendering, TLS   |
| `core/transfer/` | Rust → WebAssembly, loaded on demand: iroh device transfer              |
| `core/backup/`   | Rust → WebAssembly, loaded on demand: SQLite for backup import/export   |
| `web/`           | TypeScript client: IMAP/SMTP, SecureJoin, encrypted IndexedDB, UI       |
| `bridge/`        | Node WebSocket → TCP relay                                              |
| `site/`          | Landing page                                                            |
| `invite/`        | Invite service: one-time account links and the phone handoff            |
| `docker/`        | Images, nginx templates, Caddyfile, chatmail nginx hook                 |
| `e2e/`           | End-to-end tests and the local test relay                               |
| `docs/upstream/` | Patches proposed to chatmail/relay and chatmail/core                    |

## Running locally

```sh
./build-wasm.sh                          # needs the wasm32-unknown-unknown target, clang and llvm-ar
(cd bridge && pnpm install && HOST_MAP=_chatmail.test=172.30.99.10 node server.mjs) &
cd web && pnpm install && pnpm dev       # Vite forwards /bridge to the bridge on :8080
```

`scripts/dev-local.sh` serves the built client (`web/dist`) on `http://127.0.0.1:8080`. It uses
the test relay as default relay and the invite service on port 8084 for the phone handoff.

The bridge reaches hosts outside public DNS only through `HOST_MAP=name=ip`.

## Tests

The end-to-end tests run the web client in a browser against Delta Chat core
(`deltachat-rpc-server`) and a chatmail relay in Docker (`e2e/relay`, domain `_chatmail.test`).

```sh
python -m venv work/venv && work/venv/bin/pip install -r e2e/requirements.txt
work/venv/bin/playwright install chromium firefox   # or set CHROMIUM_PATH
e2e/run-local.sh                                    # builds everything and runs all tests
```

Single runs, after building the client:

```sh
work/venv/bin/pytest e2e -k reactions               # one test
work/venv/bin/pytest e2e --browser firefox          # in Firefox
work/venv/bin/pytest e2e -n 4                       # in parallel
work/venv/bin/pytest e2e -m exclusive               # tests that change the whole relay
RELAY=nine.testrun.org RELAY_IP= work/venv/bin/pytest e2e   # against a public relay
```

- `-n` skips the tests marked `exclusive`. `e2e/run-local.sh` and CI run them afterwards in a
  second pass. `E2E_WORKERS` sets the number of workers for `e2e/run-local.sh`.
- Too many workers make chatmail refuse registrations for lack of memory.
- Each test stops after 90 seconds. Failed tests leave a Playwright trace and a screenshot in
  `work/test-results`. CI uploads them as the artifact `e2e-results`.
- `e2e/test_transfer.py` needs a `deltachat-rpc-server` built with
  `docs/upstream/0003-backup-transfer-relay.patch`, set in `DC_RPC_SERVER`. Without it these tests
  are skipped.

### Benchmark

`e2e/test_bench.py` measures unlocking and opening chats in profiles with 5,000 to 50,000 generated
messages. Set the sizes with `BENCH_SIZES=messages:images,...`.

```sh
(cd web && pnpm exec vite build --mode bench)
work/venv/bin/pytest e2e -m bench -s                # results in work/bench.jsonl
(cd web && pnpm run build)                          # rebuild before the other tests
```

## Backup schema

Backup export starts from `web/src/dc/backup-schema.sql`, an empty profile of the pinned Delta Chat
core. After updating `deltachat-rpc-server` in `e2e/requirements.txt`, regenerate it:

```sh
work/venv/bin/python -I scripts/backup-schema.py
```

## Third-party licences

The build writes `dist/licenses.txt`, linked in the settings, with the licence texts of everything
it ships: the npm packages in the bundle, the Rust crates and standard library in the WebAssembly
(collected by `build-wasm.sh` into `web/src/wasm/licenses/`) and the webxdc apps. A package
without its own licence file gets the text for its SPDX id from `web/licenses/`; the build fails
if that is missing.

## Adding a webxdc app

Postmännche runs only the webxdc apps in `web/webxdc/`. The build checks each archive against its
SHA-256 in `apps.json`, unpacks it into `dist/webxdc/<name>/` with Postmännche's `webxdc.js`, and
writes their CSP into `build.json` (`webxdcCsp`). The servers send that CSP for `webxdc/`.

To add an app or a new version:

- Download the release, add its `.xdc` file and an entry with its SHA-256, source and licence
  (SPDX id) to `apps.json`. Keep the old version as long as chats may contain it: Postmännche recognises an
  instance by the exact files of a shipped version.
- Review the code. It must not open network connections (including WebRTC) or turn data from
  status updates into code. The CSP only stops code that peers smuggle in.
- Inline handlers are allowed by their hashes; a handler with a character reference fails the
  build, because the browser hashes the decoded value.
- Add an e2e test that uses the app against Delta Chat core, like `e2e/test_webxdc.py`.

## Adding a language

A new language needs:

- `web/src/i18n/<code>.ts` (the compiler reports missing keys)
- an entry in `invite/i18n.mjs`
- `site/index.<code>.html`
- the language code in the map and the locations of `docker/site/default.conf.template`

The web client and the invite pages share the chosen language through the cookie
`postmaennche_lang`. The landing page sets no cookie: its pages live at `/de/` and `/en/`, and
`/` redirects by `Accept-Language`.
