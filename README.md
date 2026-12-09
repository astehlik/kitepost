# Postmännche

End-to-end encrypted chat in the browser, for the Delta Chat network. Postmännche runs entirely in
the browser and works with the official Delta Chat apps: chats, groups, voice messages, invite links
and polls. It is an independent project, not affiliated with Delta Chat. The name is Hessian for
"little postman". Project page: [www.postmaennche.de](https://www.postmaennche.de).

Encryption, keys, MIME and TLS are Rust compiled to WebAssembly. They reuse code and crates from
[chatmail/core](https://github.com/chatmail/core) (rPGP, mailparse, mail-builder, rustls).

```
browser ── TLS inside WebSocket ──▶ bridge ── TCP ──▶ chatmail relay (IMAPS 993 / SMTPS 465)
```

Browsers cannot open TCP connections, so a small bridge forwards the bytes. TLS ends in the
browser, so the bridge sees only ciphertext.

Audio and video calls work with the Delta Chat apps in one-to-one chats.

Postmännche is available in English and German.

## Devices

- **New profile:** Postmännche shows a QR code. Scan it with Delta Chat on your phone to add each
  other as contacts.
- **Profile from the phone:** in Delta Chat, choose Settings → Chats and media → Export backup,
  then "Import backup…" in Postmännche. Both devices then stay in sync like two Delta Chat devices.
- **Profile to the phone:** Settings → Set up phone. It hands the profile over through the invite
  service. Without it, use Settings → Export backup, then "Restore from backup" in Delta Chat.
- **Another browser:** Settings → "Transfer to another device". Keep both browsers open until the
  transfer is complete.

Use the login credentials only for the first device. Two devices that log in separately get
different keys and cannot read each other's messages.

Not supported yet: encrypted backups, broadcast channels and webxdc apps other than the poll.

## Compared to slothfulchat

[slothfulchat](https://github.com/experintellia/slothfulchat-web) also brings Delta Chat to the
browser. As of December 2026:

|                     | Postmännche                                                  | slothfulchat                                                  |
| ------------------- | ------------------------------------------------------------ | ------------------------------------------------------------- |
| Approach            | Own implementation of the protocol, reusing core's crates    | The whole Delta Chat core in WebAssembly, with a patch stack  |
| Interface           | Written for the browser and phones                           | Delta Chat Desktop's interface                                |
| Features            | Chats, groups, voice messages, invite links, polls; missing ones listed above | Delta Chat core's full set                                    |
| Calls               | Audio and video, one-to-one                                  | Audio and video, one-to-one                                   |
| Connection to relay | Bridge from WebSocket to TCP, TLS ends in the browser        | Bridge from WebSocket to TCP, TLS ends in the browser         |
| Local data          | Encrypted with a passphrase                                  | Not encrypted; opt-in encryption is proposed                  |
| Code integrity      | Reproducible build, subresource integrity, strict CSP        | None documented                                               |
| Further devices     | Transfer between browsers, handoff to the phone, backups     | Backups; the transfer is hidden in the browser                |
| License             | MPL-2.0                                                      | GPL-3.0                                                       |

## Deploy

```sh
cp .env.example .env      # set BRIDGE_ALLOWED_HOSTS to your relay
docker compose up -d --build
```

See [docs/deployment.md](docs/deployment.md) for the reverse proxy, running on a chatmail relay
and the invite service.

## Documentation

- [Deployment](docs/deployment.md)
- [Security model and build verification](docs/security.md)
- [Bridge on your computer](docs/local-bridge.md)
- [Development and tests](docs/development.md)
- [Patches proposed upstream](docs/upstream/README.md)

## License

[MPL-2.0](LICENSE). Parts of `core/` are ported from chatmail/core (MPL-2.0). The bundled poll
app is [webxdc/poll](https://codeberg.org/webxdc/poll) (MPL-2.0).
