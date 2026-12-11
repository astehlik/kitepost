# Security model

- **End-to-end encryption** as in Delta Chat core: Ed25519/X25519 keys, SEIPDv2 (AES-128-OCB) when
  all recipients support it, signed messages, protected headers (RFC 9788), Autocrypt and gossip.
- **SecureJoin v3** for contacts and groups, with the same checks as core.
- **TLS ends in the browser** (rustls, WebPKI roots). The bridge cannot read or change traffic.
- **Encrypted storage:** IndexedDB records are sealed with AES-256-GCM. The key is derived from the
  passphrase (PBKDF2-SHA256, 600,000 iterations) and cannot be extracted.
- **Strict CSP:** only same-origin scripts run. Messages are rendered as text. Only PNG, JPEG, GIF
  and WebP images are shown inline.
- **Bridge:** connects only to ports 993 and 465 on public IP addresses. It checks the IP after DNS
  resolution, which blocks DNS rebinding. It also checks the Origin, limits connections per IP and
  can be restricted to your relays with `BRIDGE_ALLOWED_HOSTS`. A bridge on the user's computer
  (`--origin`) listens on 127.0.0.1, accepts only the given origins and never its own Host header,
  so a website cannot reach it through DNS rebinding. For the device transfer it also forwards
  WebSockets to iroh relays, only `wss://<host>/relay` on port 443 of public IP addresses; it ends
  that TLS connection itself, but the transfer inside stays end-to-end encrypted.
- **Device transfer** runs end-to-end encrypted over iroh (QUIC). The QR code carries the key; the
  iroh relay forwards only ciphertext. An iroh relay on another origin must be listed in
  `CONNECT_SRC`; relays that only the bridge on the user's computer reaches are dialed through it.
- **Calls** are WebRTC like in the Delta Chat apps: the offer and answer travel in end-to-end
  encrypted messages, and the media go peer to peer with DTLS-SRTP, whose keys the signed SDP
  carries. If no direct path works, the media go through the TURN server that the relay announces
  (IMAP METADATA), or, like core, through `turn.delta.chat` for relays without one. A TURN server
  only forwards ciphertext but sees both IP addresses, as does the other side of a direct
  connection.
- **Webxdc apps:** Postmännche runs only the apps it ships, currently the poll, pinned by SHA-256 in
  `web/webxdc/apps.json`. A received `.xdc` file only selects the shipped copy with the same files;
  its own bytes never run. The app runs in a sandboxed frame with an opaque origin, so it cannot
  reach Postmännche's storage. Its CSP lists the hashes of the app's inline scripts and handlers and
  allows nothing else, so markup that a chat member puts into a poll cannot run code. Postmännche's
  own CSP keeps the frame on Postmännche's origin. Browsers let every script open WebRTC connections,
  which a CSP cannot prevent; only reviewed app code runs, and it does not use them.
- **Subresource integrity:** `index.html` contains the hash of every script, style and
  WebAssembly file. The browser refuses any file that differs, so `index.html` alone decides which
  code runs.

Every web app has one limit: the server delivers the code on each visit. Users trust the operator
every time they load the page. Subresource integrity reduces this trust to `index.html` and the
service worker `sw.js`.

Hostnames starting with `_` skip certificate chain validation, like in core. They cannot get public
certificates and are used for test relays.

## Verifying the web client

`docker/app/Dockerfile` builds the web client reproducibly. CI builds it a second time in another
directory and fails if any file differs.

Each build writes `build.json` with the commit, the SHA-256 of every file and a build digest over
these hashes. Postmännche shows commit and digest under Settings → Version. The release notes list
them too.

To check what a server delivers:

```sh
python3 scripts/verify-build.py https://web.example.org/app/
```

If the printed digest matches the release notes, the server delivers that release. To check a
commit without a release, build it and compare:

```sh
git checkout <commit>
docker buildx build -f docker/app/Dockerfile --target web-out --output work/dist .
python3 scripts/verify-build.py work/dist
```

Build in this image only: other build environments produce different WebAssembly.

The check covers what the server delivered to you. A server can deliver other files to other
visitors.
