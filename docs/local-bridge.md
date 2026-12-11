# Bridge on your computer

Browsers cannot open mail connections themselves, so Postmännche reaches relays through a bridge.
The server's bridge usually connects only to the server's own relays. For other relays, you can run
the bridge on your own computer: Postmännche then connects to those relays over your own internet
access. The bridge only passes on encrypted data; TLS ends in the browser.

In Postmännche, "A completely different address" and "Everything through this computer" on the
first screen of the setup, and "Use a bridge on this computer" where a relay is refused, show the
steps for your system with the command for the server you use. Once the bridge runs, "Check and
use" connects your profile to it. You can change or remove it under Settings → Relays.

The transfer to another browser also goes through the bridge for these relays: it forwards the
connection to the relay's iroh relay (`wss://<relay>/relay`, port 443 only), which the server's CSP
does not allow. The transfer stays end-to-end encrypted between the two browsers. A browser that
opens a transfer link for such a relay asks for the bridge before the passphrase.

The server must allow this (`LOCAL_BRIDGE=1`, see [deployment](deployment.md)).

## Download

Each [release](https://github.com/astehlik/postmaennche/releases/latest) has the bridge as a single
program:

| System                | File                                 |
| --------------------- | ------------------------------------ |
| Windows               | `postmaennche-bridge-windows-x64.exe` |
| macOS (Apple silicon) | `postmaennche-bridge-macos-arm64`    |
| macOS (Intel)         | `postmaennche-bridge-macos-x64`      |
| Linux (x86-64)        | `postmaennche-bridge-linux-x64`      |
| Linux (ARM64)         | `postmaennche-bridge-linux-arm64`    |

`SHA256SUMS` in the release lists their checksums.

## Start

Replace `https://chat.example.org` with the address of the Postmännche page you use. The bridge
then accepts connections only from that page.

Windows, in PowerShell:

```powershell
& "$HOME\Downloads\postmaennche-bridge-windows-x64.exe" --origin https://chat.example.org
```

Windows may warn that the program is unknown: choose "More info", then "Run anyway".

macOS, in Terminal:

```sh
cd ~/Downloads
chmod +x postmaennche-bridge-macos-arm64
xattr -c postmaennche-bridge-macos-arm64   # downloaded programs are quarantined
./postmaennche-bridge-macos-arm64 --origin https://chat.example.org
```

Linux:

```sh
cd ~/Downloads
chmod +x postmaennche-bridge-linux-x64
./postmaennche-bridge-linux-x64 --origin https://chat.example.org
```

Docker, on any system:

```sh
docker run --rm -p 127.0.0.1:8793:8793 ghcr.io/astehlik/postmaennche-bridge:latest \
  --origin https://chat.example.org --host 0.0.0.0 --port 8793
```

The bridge listens on `ws://127.0.0.1:8793/`. Another port: `--port <n>`, and the matching address
in Postmännche. Keep the bridge running while you use Postmännche. Browsers may ask whether the page
may access devices on your local network; allow it, as the bridge runs on your computer.

The program remembers the address and the port. Later, starting it without arguments is enough,
e.g. by a double-click.

## Start automatically

Add `--install` to the command above, e.g. on Linux:

```sh
./postmaennche-bridge-linux-x64 --origin https://chat.example.org --install
```

The program copies itself to a fixed place, starts there and from now on starts with your computer:
on Windows minimized at login, on macOS as a LaunchAgent, on Linux as a systemd user service or,
without systemd, through the desktop's autostart. `--uninstall` stops it and removes the copy, the
autostart entry and the remembered settings.

Docker: replace `--rm` with `-d --restart unless-stopped`.

## Update

When Postmännche needs a newer bridge, its setup dialog says so. Download the program again and
run it with `--install` as above; it replaces the copy. Without `--install`, stop the old program
and start the new one. With Docker, `docker pull` the image before starting it.

## Security

- The bridge listens only on 127.0.0.1, unreachable from other devices.
- It accepts WebSocket connections only from the pages given with `--origin`. A website you visit
  meanwhile cannot use it, and it serves no pages that DNS rebinding could pose as.
- It connects only to ports 993 and 465 on public addresses, like the server's bridge.
- It cannot read your mail: the TLS connection to the relay starts in the browser.
