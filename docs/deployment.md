# Deployment

## Docker Compose

```sh
cp .env.example .env      # set BRIDGE_ALLOWED_HOSTS to your relay
docker compose up -d --build
```

This starts two services on `127.0.0.1` for a reverse proxy on the host:

| Service  | Port | Path      | Purpose                      |
| -------- | ---- | --------- | ---------------------------- |
| `app`    | 8082 | `/app/`   | web client                   |
| `bridge` | 8083 | `/bridge` | WebSocket relay to IMAP/SMTP |

The client uses relative URLs and works under any path. To use another path for the bridge, set
`BRIDGE_URL`. `.env.example` describes every setting. Let `/` redirect to `/app/`; the project's
landing page lives in its own repository,
[postmaennche-website](https://github.com/astehlik/postmaennche-website).

Restrict the bridge to your relays with `BRIDGE_ALLOWED_HOSTS`. List every relay your users add in
Delta Chat: a profile with several relays connects to each of them. The bridge publishes the list at
`<bridge>/policy`; the client lists those relays on the first screen of its setup, before the
passphrase, offers only them for new addresses, names them on the login form and marks the profile's
other relays in the settings. Without a restriction and without `LOCAL_BRIDGE=1` that screen is left
out, and so is it for an invite link whose relay the bridge connects to.

With `LOCAL_BRIDGE=1`, users reach the other relays through a bridge on their own computer
([local bridge](local-bridge.md)): their traffic to those relays leaves from their own address, not
from your server's. The setting adds `127.0.0.1` and `localhost` to the CSP's `connect-src`, and the
client then offers the setup on that first screen and wherever a relay is refused.

### Images

CI publishes `ghcr.io/<owner>/postmaennche-{app,bridge,invite}` after all jobs on `main` passed:

- `edge`: the latest commit on `main`
- `sha-<commit>`: every tested commit
- `1.2.3`, `1.2`, `latest`: added when the tag `v1.2.3` is pushed on a tested commit

Pushes that change only the docs (`docs/`, Markdown files in the root, `LICENSE`) skip the build
and tests and publish nothing. A tag on such a commit gets the images of the last tested commit
before it; the release notes then name that commit.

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
	redir / /app/ 302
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
- Mount `docker/chatmail/webapps.conf` into `/etc/nginx/custom.d/`. It routes `/app/`, `/bridge`
  and `/join/` to the ports on `127.0.0.1` and redirects `/` to `/app/`.
- Set `CMDEPLOY_STAGES=configure,activate` on the chatmail container. Otherwise a recreated
  container runs Debian's default configs (see [upstream/README.md](upstream/README.md)).
- Set `BRIDGE_MAX_CONNECTIONS_PER_IP=500`: behind chatmail's nginx every client has the address
  `127.0.0.1`.

## Invite service

When open registration is closed (`/etc/chatmail-nocreate`), the invite service hands out one-time
links that create accounts. It runs on the relay host as the relay's `vmail` user and writes
accounts into its mailbox directory. Set `SIGNUP=invite` for the app, so the client creates no new
addresses on `DEFAULT_RELAY` and tells people to ask for an invite link instead. With
`LOCAL_BRIDGE=1` it still offers new profiles, on another chatmail relay through the bridge on the
user's computer.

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
