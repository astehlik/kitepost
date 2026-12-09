# Upstream proposals

Patches 0001 and 0002 are against the chatmail/relay repository (the Docker image ships it in `/opt/chatmail`)
and were tested with the local relay in `e2e/relay`.

## 0001: include hook for operator-defined nginx locations

**Title:** nginx: include operator locations from /etc/nginx/custom.d

Port 443 on a relay is taken by nginx's ALPN stream router, so operators who want to serve anything
else on the relay's hostname (a landing page, a web client, an invite page) have to patch
`nginx.conf.j2` or put a second TLS proxy in front, which breaks IMAP/SMTP over 443 unless it routes
by ALPN as well.

This adds `include /etc/nginx/custom.d/*.conf;` to the main HTTPS server and creates the directory
during deploy. It is empty by default, so nothing changes for existing relays. Operators can mount or
drop in files with additional `location` blocks. Exact and longer prefix matches take precedence
over the relay's own `location /`, while `/new`, `/mxdeliv`, `/relay`, autoconfig and MTA-STS keep
working.

## 0002: keep the deploy fingerprint in the container filesystem

**Title:** docker: recreated containers skip the deploy and run default configs

`chatmail-init.sh` stores the deploy fingerprint in `/etc/chatmail/.deploy-fingerprint`. With the
documented setup `/etc/chatmail` is a persistent volume, but the rendered configs (`/etc/postfix`,
`/etc/dovecot`, `/etc/nginx`, …) live in the container filesystem.

Steps to reproduce:

1. Start the relay with `./config:/etc/chatmail` mounted and let it deploy.
2. `docker compose up -d --force-recreate` (or `down` + `up`, or any change to the compose file).
3. The log shows `No changes detected (…), skipping deploy.`; Postfix, Dovecot and nginx run with
   Debian's default configuration (no TLS on 993/465, nothing on 443). The healthcheck still reports
   *healthy* because the services are active.

The patch moves the fingerprint to `/etc/chatmail-deploy-fingerprint`, next to the configs it
describes: a recreated container always deploys, while a plain restart still skips it. Until this is
merged, `CMDEPLOY_STAGES=configure,activate` works around it by deploying on every start.

## 0003: offer "Add second device" through the relay's iroh relay

**Repository:** chatmail/core

**Title:** imex: let backup transfer use the chatmail server's iroh relay

`BackupProvider::prepare` binds its iroh endpoint with `RelayMode::Disabled`, so the `DCBACKUP` QR
code only carries direct addresses. That works when both devices share a network, but not for a
receiver that cannot reach the provider directly. Browsers are such a receiver: they cannot send UDP
and only reach iroh nodes through a relay over WebSocket.

Chatmail servers already run an iroh relay and advertise it via the `irohrelay` IMAP METADATA entry,
which core uses for webxdc realtime channels. The patch uses that relay for the backup transfer too:

- the provider binds with `RelayMode::Custom(<server relay>)` when the server advertises one, waits
  up to 10 seconds for the relay connection and then includes its URL in the QR code; without an
  advertised relay nothing changes;
- the getter uses the relay from the QR code, so two native devices on different networks can
  transfer as well. Direct addresses still come first, the relay is the fallback.

No third-party relay is involved: the data only passes the user's own chatmail server, end-to-end
encrypted by QUIC between the devices and authenticated by the node id and auth token from the QR
code. Postmännche's `e2e/test_transfer.py` tests the patched provider against the browser receiver
and the patched getter against the browser provider.

## 0004: the backup getter can wait a minute after the transfer is done

**Repository:** chatmail/core

**Title:** imex: get_backup2() waits for the idle timeout when the provider's close is lost

No patch yet; this describes a problem found with Postmännche's browser receiver, which follows the same
protocol as `get_backup2()` in `src/imex/transfer.rs`.

After importing, the getter writes the one-byte acknowledgement, calls `finish()` and then awaits
`send_stream.stopped()`. The provider (`BackupProvider::handle_connection`) reads exactly that byte
with `read_exact` and returns, which drops its streams and the connection. It never reads the
stream to its end, so `stopped()` on the getter only resolves when the provider's STOP_SENDING or
CONNECTION_CLOSE arrives. A CONNECTION_CLOSE is not retransmitted: when that packet is lost, the
getter waits for the QUIC idle timeout, which `get_backup2()` sets to 60 seconds.

The import is already complete at that point and `ImexProgress(1000)` has been emitted, but
`get_backup()` returns up to a minute later and keeps the ongoing process allocated until then.

Postmännche saw this over the iroh relay (`RelayMode::Custom`, see 0003) in about 3 of 100 transfers
in `e2e/test_transfer.py::test_second_device_by_qr`; logging showed the wait in `stopped()`.
Direct connections were not tested. Postmännche now gives the acknowledgement and closing the
endpoint at most three seconds (`core/transfer/src/lib.rs`, `receive()`).

Possible fixes, either is enough:

- the getter bounds the wait for `stopped()` with a short timeout, since nothing depends on it
  after the import;
- the provider, after reading the acknowledgement, waits for the getter to close the connection
  (`conn.closed()` with a timeout) instead of dropping it, and the getter closes the connection
  once `stopped()` resolved. Then a lost packet is retransmitted instead of ending the wait.
