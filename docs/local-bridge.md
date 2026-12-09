# Bridge on your computer

Browsers cannot open mail connections themselves, so Postmännche reaches relays through a bridge.
The server's bridge usually connects only to the server's own relays. For other relays, you can run
the bridge on your own computer: Postmännche then connects to those relays over your own internet
access. The bridge only passes on encrypted data; TLS ends in the browser.

In Postmännche, "Use a bridge on this computer" shows the steps for your system with the command for
the server you use. Once the bridge runs, "Check and use" connects your profile to it. You can change
or remove it under Settings → Relays.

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

## Start automatically

Linux with systemd, with the program in `~/bin`: save as
`~/.config/systemd/user/postmaennche-bridge.service`, then run
`systemctl --user enable --now postmaennche-bridge`:

```ini
[Unit]
Description=Postmännche bridge

[Service]
ExecStart=%h/bin/postmaennche-bridge-linux-x64 --origin https://chat.example.org
Restart=on-failure

[Install]
WantedBy=default.target
```

Docker: replace `--rm` with `-d --restart unless-stopped`.

## Update

When Postmännche needs a newer bridge, its setup dialog says so. Download the program again, stop
the old one and start the new one; with Docker, `docker pull` the image before starting it.

## Security

- The bridge listens only on 127.0.0.1, unreachable from other devices.
- It accepts WebSocket connections only from the pages given with `--origin`. A website you visit
  meanwhile cannot use it, and it serves no pages that DNS rebinding could pose as.
- It connects only to ports 993 and 465 on public addresses, like the server's bridge.
- It cannot read your mail: the TLS connection to the relay starts in the browser.
