# Deployment

## Docker Compose

```sh
cp .env.example .env      # set BRIDGE_ALLOWED_HOSTS to your relay
docker compose up -d --build
```

This starts three services on `127.0.0.1` for a reverse proxy on the host:

| Service  | Port | Path      | Purpose                      |
| -------- | ---- | --------- | ---------------------------- |
| `site`   | 8081 | `/`       | landing page                 |
| `app`    | 8082 | `/app/`   | web client                   |
| `bridge` | 8083 | `/bridge` | WebSocket relay to IMAP/SMTP |

The client uses relative URLs and works under any path. To use other paths, set `APP_URL` and
`BRIDGE_URL`. `.env.example` describes every setting.

The landing page writes no access log, so it stores no visitor addresses. Its footer links an
imprint and a privacy policy, and hides the links when neither is configured:

- With `IMPRINT_ADDRESS` (name, postal address and further contact lines, one line each), the
  site serves its own page at `legal`: the imprint and a privacy notice for the landing page as
  it ships (no logs, no cookies, no content from other servers). Check that it fits your
  setup, e.g. when a hosting provider or a CDN serves the page.
- Otherwise `IMPRINT_URL` and `PRIVACY_URL` link pages elsewhere.

Restrict the bridge to your relays with `BRIDGE_ALLOWED_HOSTS`. List every relay your users add in
Delta Chat: a profile with several relays connects to each of them.

### Images

CI publishes `ghcr.io/<owner>/postmaennche-{site,app,bridge,invite}` after all jobs on `main` passed:

- `edge`: the latest commit on `main`
- `sha-<commit>`: every tested commit
- `1.2.3`, `1.2`, `latest`: added when the tag `v1.2.3` is pushed on a tested commit

## Caddy on the host

```caddyfile
web.example.org {
	handle /bridge* {
		reverse_proxy 127.0.0.1:8083
	}
	redir /app /app/ 308
	handle_path /app/* {
		reverse_proxy 127.0.0.1:8082
	}
	handle {
		reverse_proxy 127.0.0.1:8081
	}
}
```

To run the bundled Caddy on ports 80 and 443 instead:

```sh
DOMAIN=web.example.org docker compose --profile caddy up -d
```

## Same hostname as a chatmail relay

The relay's nginx owns port 443. Add Postmännche's locations to its HTTPS server.
`e2e/relay/compose.yaml` shows the setup.

- Use `docker/chatmail/nginx-hook.sh` as entrypoint of the chatmail container. On every start it
  adds `include /etc/nginx/custom.d/*.conf;` to the image's nginx template, so image updates keep
  working.
- Mount `docker/chatmail/webapps.conf` into `/etc/nginx/custom.d/`. It routes the landing page
  (`/`, `/de/`, `/en/`, `/landing/` and `/icon.svg`), `/app/`, `/bridge` and `/join/` to the
  ports on `127.0.0.1`.
- To run the relay without the landing page, e.g. because it lives on its own domain, replace
  the landing page's locations with `location = / { return 302 /app/; }`
  and start only the other services.
- Set `CMDEPLOY_STAGES=configure,activate` on the chatmail container. Otherwise a recreated
  container runs Debian's default configs (see [upstream/README.md](upstream/README.md)).
- Set `BRIDGE_MAX_CONNECTIONS_PER_IP=500`: behind chatmail's nginx every client has the address
  `127.0.0.1`.

## Invite service

When open registration is closed (`/etc/chatmail-nocreate`), the invite service hands out one-time
links that create accounts. It runs on the relay host as the relay's `vmail` user and writes
accounts into its mailbox directory.

```sh
docker compose --profile invite up -d   # set MAIL_DOMAIN, INVITE_ADMIN_TOKEN, CHATMAIL_MAILBOXES_DIR
```

- `/join/admin`: create, list and revoke invites, and delete the accounts they created. Log in with
  `INVITE_ADMIN_TOKEN`. Each link is shown once; the service stores only its hash.
- `/join/<token>`: the invited person creates the account there and gets guided to the web client
  or to Delta Chat on the phone.
- `/join/handoff`: "Set up phone" in the web client uploads an encrypted backup here. The phone
  downloads it once within 15 minutes. `INVITE_HANDOFF_MAX_MB` and `INVITE_HANDOFF_TOTAL_MB` limit
  the storage.

Uploads need a larger `client_max_body_size` for `/join/`, as in `docker/chatmail/webapps.conf`.
Set `INVITE_PUBLIC_URL` if the service is not at `https://<host>/join/`.
