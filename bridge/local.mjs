// The command line of the bridge on a user's computer: arguments, remembered settings and autostart.

import { execFileSync, spawn } from 'node:child_process';
import { chmodSync, copyFileSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, platform } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { isSea } from 'node:sea';
import { parseArgs } from 'node:util';

const NAME = 'postmaennche-bridge';
const LAUNCH_AGENT = 'de.postmaennche.bridge';
const RUN_KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run';
const RUN_VALUE = 'Postmaennche bridge';

const USAGE = `Usage: ${NAME} --origin <url> [--port <port>] [--host <address>]
       ${NAME} [--origin <url>] [--port <port>] --install
       ${NAME} --uninstall

Runs the bridge of the Postmännche web client on this computer, so that the web client at <url>
reaches relays that its server does not connect to. It listens on 127.0.0.1, port 8793; in a
container, use --host 0.0.0.0 and publish the port on 127.0.0.1 only.

The program remembers <url> and the port: afterwards, starting it without arguments is enough.
--install starts it with this computer from now on, --uninstall stops that and removes it.`;

const win = platform() === 'win32';
const mac = platform() === 'darwin';

/** Prints `text` and exits; a window opened by a double-click on Windows stays until Enter. */
export async function fail(text, code = 1) {
  console.error(text);
  if (win && isSea() && process.stdin.isTTY) {
    console.error('\nPress Enter to close this window.');
    await new Promise(done => createInterface({ input: process.stdin }).once('line', done));
  }
  process.exit(code);
}

const configDir = () =>
  win
    ? join(process.env.APPDATA ?? join(homedir(), 'AppData', 'Roaming'), NAME)
    : mac
      ? join(homedir(), 'Library', 'Application Support', NAME)
      : join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), NAME);

/** Where --install keeps its copy: macOS does not let background programs read the Downloads folder. */
const programDir = () =>
  win
    ? join(process.env.LOCALAPPDATA ?? join(homedir(), 'AppData', 'Local'), NAME)
    : mac
      ? configDir()
      : join(process.env.XDG_DATA_HOME || join(homedir(), '.local', 'share'), NAME);

const configFile = () => join(configDir(), 'config.json');

function readConfig() {
  try {
    const c = JSON.parse(readFileSync(configFile(), 'utf8'));
    return { origin: Array.isArray(c.origin) ? c.origin.map(String) : undefined, port: c.port && String(c.port) };
  } catch {
    return {};
  }
}

function writeConfig(c) {
  mkdirSync(configDir(), { recursive: true });
  writeFileSync(configFile(), `${JSON.stringify(c, null, 2)}\n`);
}

const run = (cmd, ...a) => execFileSync(cmd, a, { stdio: ['ignore', 'ignore', 'pipe'] });
const tryRun = (cmd, ...a) => {
  try {
    run(cmd, ...a);
    return true;
  } catch {
    return false;
  }
};

const xml = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function systemdUnit(exe) {
  return `[Unit]
Description=Postmännche bridge

[Service]
ExecStart="${exe}"
Restart=on-failure

[Install]
WantedBy=default.target
`;
}

function desktopEntry(exe) {
  return `[Desktop Entry]
Type=Application
Name=Postmännche bridge
Exec="${exe}"
NoDisplay=true
`;
}

function launchAgent(exe) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${LAUNCH_AGENT}</string>
  <key>ProgramArguments</key><array><string>${xml(exe)}</string></array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><dict><key>SuccessfulExit</key><false/></dict>
</dict>
</plist>
`;
}

const systemdDir = () => join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'systemd', 'user');
const autostartFile = () =>
  join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'autostart', `${NAME}.desktop`);
const agentFile = () => join(homedir(), 'Library', 'LaunchAgents', `${LAUNCH_AGENT}.plist`);
const hasSystemd = () => tryRun('systemctl', '--user', 'show-environment');
const gui = () => `gui/${process.getuid()}`;

/** Stops the copy that --install started, so it can be replaced or removed. */
function stopInstalled(exe) {
  // Matched by path and not by name: taskkill /IM would also end this process. Waits so the file can be removed.
  if (win)
    tryRun(
      'powershell.exe',
      '-NoProfile',
      '-Command',
      `Get-Process -Name '${NAME}' -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq '${exe.replaceAll("'", "''")}' -and $_.Id -ne ${process.pid} } | ForEach-Object { $_.Kill(); $_.WaitForExit(5000) }`,
    );
  else if (mac) tryRun('launchctl', 'bootout', `${gui()}/${LAUNCH_AGENT}`);
  else {
    tryRun('systemctl', '--user', 'stop', NAME);
    tryRun('pkill', '-f', '-x', exe);
  }
}

function copyProgram(exe) {
  mkdirSync(programDir(), { recursive: true });
  // A running program file can be replaced by renaming, but not overwritten.
  const tmp = `${exe}.new`;
  copyFileSync(process.execPath, tmp);
  if (!win) chmodSync(tmp, 0o755);
  renameSync(tmp, exe);
}

function install() {
  const exe = join(programDir(), win ? `${NAME}.exe` : NAME);
  stopInstalled(exe);
  copyProgram(exe);
  if (win) {
    const start = `start "" /min "${exe}"`;
    run('reg', 'add', RUN_KEY, '/v', RUN_VALUE, '/t', 'REG_SZ', '/d', `cmd /c ${start}`, '/f');
    spawn('cmd.exe', ['/c', start], { detached: true, stdio: 'ignore', windowsVerbatimArguments: true }).unref();
  } else if (mac) {
    mkdirSync(join(homedir(), 'Library', 'LaunchAgents'), { recursive: true });
    writeFileSync(agentFile(), launchAgent(exe));
    run('launchctl', 'bootstrap', gui(), agentFile());
  } else if (hasSystemd()) {
    mkdirSync(systemdDir(), { recursive: true });
    writeFileSync(join(systemdDir(), `${NAME}.service`), systemdUnit(exe));
    run('systemctl', '--user', 'daemon-reload');
    run('systemctl', '--user', 'enable', '--now', NAME);
  } else {
    mkdirSync(join(autostartFile(), '..'), { recursive: true });
    writeFileSync(autostartFile(), desktopEntry(exe));
    spawn(exe, [], { detached: true, stdio: 'ignore' }).unref();
  }
  return exe;
}

function uninstall() {
  const exe = join(programDir(), win ? `${NAME}.exe` : NAME);
  stopInstalled(exe);
  if (win) tryRun('reg', 'delete', RUN_KEY, '/v', RUN_VALUE, '/f');
  else if (mac) rmSync(agentFile(), { force: true });
  else {
    tryRun('systemctl', '--user', 'disable', NAME);
    rmSync(join(systemdDir(), `${NAME}.service`), { force: true });
    tryRun('systemctl', '--user', 'daemon-reload');
    rmSync(autostartFile(), { force: true });
  }
  rmSync(programDir(), { recursive: true, force: true });
  rmSync(configDir(), { recursive: true, force: true });
}

function readArgs() {
  try {
    return parseArgs({
      options: {
        origin: { type: 'string', multiple: true },
        port: { type: 'string' },
        host: { type: 'string' },
        install: { type: 'boolean' },
        uninstall: { type: 'boolean' },
        help: { type: 'boolean', short: 'h' },
      },
    }).values;
  } catch (e) {
    return fail(`${e.message}\n\n${USAGE}`, 2);
  }
}

const args = await readArgs();
if (args.help) {
  console.log(USAGE);
  process.exit(0);
}
// Only the downloaded program remembers settings and installs itself; node and Docker leave no files.
const program = isSea();
if ((args.install || args.uninstall) && !program)
  await fail('--install and --uninstall work only in the downloaded program.', 2);
if (args.uninstall) {
  uninstall();
  console.log('The bridge no longer starts with this computer and is removed.');
  process.exit(0);
}
const saved = program ? readConfig() : {};
const origin = args.origin ?? saved.origin;
if (program && !origin) await fail(USAGE, 2);

/** Started by a user with --origin: serves only that web client, from this computer. */
export const LOCAL = !!origin;
if (LOCAL) {
  let origins;
  try {
    origins = origin.map(o => new URL(o).origin);
  } catch {
    await fail(`Not a URL: ${origin.join(' ')}\n\n${USAGE}`, 2);
  }
  const port = args.port ?? saved.port ?? '8793';
  if (program && (args.origin || args.port)) writeConfig({ origin: origins, port });
  if (args.install) {
    const exe = install();
    console.log(`The bridge now starts with this computer (${exe}) and runs on ws://127.0.0.1:${port}/.`);
    process.exit(0);
  }
  Object.assign(process.env, {
    ALLOWED_ORIGINS: origins.join(','),
    PORT: port,
    HOST: args.host ?? '127.0.0.1',
    STATIC_DIR: '',
    TRUST_PROXY: '',
    MAX_CONNECTIONS_PER_IP: process.env.MAX_CONNECTIONS_PER_IP ?? '64',
  });
}
