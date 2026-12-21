#!/usr/bin/env node
// Checkout-mode fleet dispatcher (the implementation behind the thin ./fleet
// shim). Single file, dependency-free: everything here either spawns an
// existing entry point (npm/tsx/node/curl) or manages the checkout's local
// Web UI service directly.
//
// Structure (migration from the old 445-line POSIX launcher):
//   - install [all] [--name CORE]   full checkout install (deps + local core + UI service)
//   - install <component>           ui|tui|network|docs|browser|packs (was: setup <component>)
//   - uninstall [--name] [--purge]  remove checkout components; data kept unless --purge
//   - ui|tui|docs|browser|status    run pieces
//   - pack ...|device ...|network ...|core ...  delegate to existing tool entry points
//   - service ...                   manage the checkout's Web UI service (unit owned by this checkout)
//
// Design rule: the launcher owns no business logic beyond service files —
// shared service machinery lives in apps/fleet-backend/src/cli (binary mode
// uses the same core-service/service helpers), so the two modes cannot drift.
import { spawnSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
// OS from `uname -s` (like the previous launcher): checkout mode is driven
// through a shell shim, and CI/service checks stub uname to exercise the
// darwin/linux branches on any host.
const unameOs = (() => {
  const r = spawnSync('uname', ['-s'], { encoding: 'utf8' });
  return r.status === 0 ? r.stdout.trim() : process.platform;
})();
const OS = unameOs === 'Darwin' ? 'Darwin' : unameOs === 'Linux' ? 'Linux' : unameOs;
const FLEET_HOME = process.env.FLEET_HOME ?? join(process.env.XDG_DATA_HOME ?? join(homedir(), '.local', 'share'), 'meall-fleet');
const UNIT_DIR = join(process.env.XDG_CONFIG_HOME ?? join(homedir(), '.config'), 'systemd', 'user');
const UNIT_FILE = join(UNIT_DIR, 'meall-fleet-ui.service');
const LAUNCHD_DIR = join(homedir(), 'Library', 'LaunchAgents');
const LAUNCHD_LABEL = 'meall-fleet-ui';
const LAUNCHD_PLIST = join(LAUNCHD_DIR, `${LAUNCHD_LABEL}.plist`);
const HUB_HOST = process.env.FLEET_HUB_HOST ?? '127.0.0.1';
const HUB_PORT = process.env.FLEET_HUB_PORT ?? '14781';

const usage = `Usage: fleet COMMAND
  install [all] [--name CORE]  Set up clients, local core, and local Web UI service
                             (Linux with systemd, or macOS; macOS uses launchd without sudo)
  install ui|tui|network|docs|browser|packs  Install one component's dependencies
  uninstall [--name CORE] [--purge]  Remove local components; preserve data by default
  ui                 Run the local Web UI hub in foreground
  tui [device...]    Run the TUI; without a device, choose from the configured devices
  docs [OPTIONS]      Serve documentation with Zensical at http://127.0.0.1:8000
  status [--json]    Show configured devices; --json prints full data
  device add|update|start|edit|remove ...
  network export|import ...  Encrypted portable network bundle
  core login|providers|status TARGET|local ...
  core pack install|list|activate|deactivate|uninstall TARGET|local [FILE|PACK_ID]
  core pack bundle-install TARGET [--bundle-dir DIR] [--json]  Install the shipped core pack bundle inactive
  core pack requests|review|approve|decline TARGET [REQUEST_ID] [--sha256 HASH] [--json]
  pack build DIR [--out ZIP] [--json]  Build a self-contained extension pack
  pack validate ZIP [--runtime] [--json]  Validate without importing into the daily-use core
  pack validator [--image NAME]  Build the isolated runtime validator image
  browser [OPTIONS]   Run the opt-in authenticated browser companion bridge
  service install|update|start|stop|restart|status|uninstall  Manage local Web UI; no device target
`;

export class UsageError extends Error {}
/** Report a usage problem and unwind; the entry point turns this into exit code 2. */
const die = (msg) => { throw new UsageError(msg); };
const say = (msg) => process.stdout.write(msg + '\n');

/** Spawn a command, inherit stdio, exit with its code. */
function run(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { stdio: 'inherit', cwd: opts.cwd ?? ROOT, env: opts.env ?? process.env });
  if (r.error) die(`${cmd}: ${r.error.message}`);
  if (r.status !== 0) process.exit(r.status ?? 1);
}

function npm(args, opts = {}) { run('npm', args, opts); }

// ---------------------------------------------------------------------------
// Web UI service helpers (checkout-owned service; the WorkingDirectory check
// is what makes a unit "belong to this checkout" — mirror of the binary CLI's
// guard in apps/fleet-backend/src/cli/service.ts).
// ---------------------------------------------------------------------------

function uiServiceMatchesRoot() {
  if (OS === 'Darwin') {
    if (!existsSync(LAUNCHD_PLIST)) return false;
    try {
      const r = spawnSync('/usr/libexec/PlistBuddy', ['-c', 'Print :WorkingDirectory', LAUNCHD_PLIST], { encoding: 'utf8' });
      return r.status === 0 && r.stdout.trim() === join(ROOT, 'apps', 'fleet-web');
    } catch { return false; }
  }
  if (!existsSync(UNIT_FILE)) return false;
  const r = spawnSync('systemctl', ['--user', 'show', 'meall-fleet-ui.service', '--property=WorkingDirectory', '--value'], { encoding: 'utf8' });
  return r.status === 0 && r.stdout.trim() === join(ROOT, 'apps', 'fleet-web');
}

function uiServiceIsActive() {
  if (OS === 'Darwin') {
    const r = spawnSync('launchctl', ['print', `gui/${process.getuid?.() ?? ''}/${LAUNCHD_LABEL}`], { stdio: 'ignore' });
    return r.status === 0;
  }
  return spawnSync('systemctl', ['--user', 'is-active', '--quiet', 'meall-fleet-ui.service'], { stdio: 'ignore' }).status === 0;
}

function uiServiceStart() {
  if (OS === 'Darwin') {
    let r = spawnSync('launchctl', ['print', `gui/${process.getuid?.() ?? ''}/${LAUNCHD_LABEL}`], { stdio: 'ignore' });
    if (r.status !== 0) {
      r = spawnSync('launchctl', ['bootstrap', `gui/${process.getuid?.() ?? ''}`, LAUNCHD_PLIST], { stdio: 'ignore' });
      if (r.status !== 0) die(`launchctl bootstrap failed for ${LAUNCHD_PLIST}`);
    }
    run('launchctl', ['kickstart', `gui/${process.getuid?.() ?? ''}/${LAUNCHD_LABEL}`]);
  } else {
    run('systemctl', ['--user', 'start', 'meall-fleet-ui.service']);
  }
}

function uiServiceStop() {
  if (OS === 'Darwin') {
    spawnSync('launchctl', ['bootout', `gui/${process.getuid?.() ?? ''}/${LAUNCHD_LABEL}`], { stdio: 'ignore' });
  } else {
    spawnSync('systemctl', ['--user', 'stop', 'meall-fleet-ui.service'], { stdio: 'ignore' });
  }
}

function uiServiceInstalled() {
  return OS === 'Darwin' ? existsSync(LAUNCHD_PLIST) : existsSync(UNIT_FILE);
}

/** Unit text for the checkout UI service (byte-compatible with the old launcher). */
export function uiUnitText() {
  return [
    '[Unit]',
    'Description=MeAll Fleet local UI hub',
    'After=network.target',
    '',
    '[Service]',
    'Type=simple',
    `WorkingDirectory=${ROOT}/apps/fleet-web`,
    `Environment=FLEET_HOME=${FLEET_HOME}`,
    `Environment=FLEET_HUB_HOST=${HUB_HOST}`,
    `Environment=FLEET_HUB_PORT=${HUB_PORT}`,
    `ExecStart=${ROOT}/fleet ui`,
    'Restart=on-failure',
    'RestartSec=3',
    '',
    '[Install]',
    'WantedBy=default.target',
    '',
  ].join('\n');
}

/** launchd plist for the checkout UI service, from the repo template. */
export function uiPlistText(nodeBin, uiPath) {
  const tpl = readFileSync(join(ROOT, 'apps', 'fleet-web', 'deploy', 'fleet-ui.plist'), 'utf8');
  const esc = (s) => s.replace(/[&|\\]/g, (c) => `\\${c}`);
  return tpl
    .replaceAll('__LABEL__', esc(LAUNCHD_LABEL))
    .replaceAll('__NODE__', esc(nodeBin))
    .replaceAll('__APP__', esc(join(ROOT, 'apps', 'fleet-web')))
    .replaceAll('__HOME__', esc(homedir()))
    .replaceAll('__FLEET_HOME__', esc(FLEET_HOME))
    .replaceAll('__HUB_HOST__', esc(HUB_HOST))
    .replaceAll('__HUB_PORT__', esc(HUB_PORT))
    .replaceAll('__PATH__', esc(uiPath))
    .replaceAll('__LOG__', esc(join(FLEET_HOME, 'ui.log')));
}

function serviceInstall() {
  if (OS === 'Darwin') {
    const nodeBin = spawnSync('sh', ['-c', 'command -v node'], { encoding: 'utf8' }).stdout.trim();
    if (!nodeBin) die('node is required to install the Web UI service.');
    const pathDirs = process.env.PATH?.split(':').filter((d) => d.startsWith('/')) ?? [];
    const uiPath = [...pathDirs, dirname(nodeBin)].join(':');
    mkdirSync(LAUNCHD_DIR, { recursive: true });
    mkdirSync(FLEET_HOME, { recursive: true });
    writeFileSync(LAUNCHD_PLIST, uiPlistText(nodeBin, uiPath));
    spawnSync('launchctl', ['bootout', `gui/${process.getuid?.() ?? ''}/${LAUNCHD_LABEL}`], { stdio: 'ignore' });
    say(`Installed LaunchAgent at ${LAUNCHD_PLIST}. Start it with: fleet service start`);
  } else {
    mkdirSync(UNIT_DIR, { recursive: true });
    mkdirSync(FLEET_HOME, { recursive: true });
    writeFileSync(UNIT_FILE, uiUnitText());
    run('systemctl', ['--user', 'daemon-reload']);
    run('systemctl', ['--user', 'enable', 'meall-fleet-ui.service']);
    say('Installed user service. Start it with: fleet service start');
  }
}

function serviceUpdate(ifInstalled) {
  if (!uiServiceMatchesRoot()) {
    if (ifInstalled) { say('Skipped Web UI refresh: no UI service for this checkout is installed.'); return; }
    die('No Web UI service is installed for this checkout. Run: ./fleet service install');
  }
  const wasActive = uiServiceIsActive();
  if (wasActive) uiServiceStop();
  try {
    say('Updating local Web UI dependencies and build...');
    npm(['ci', '--no-audit', '--no-fund', '--loglevel=error'], { cwd: join(ROOT, 'apps', 'fleet-web') });
    npm(['run', 'build'], { cwd: join(ROOT, 'apps', 'fleet-web') });
    if (wasActive) {
      uiServiceStart();
      spawnSync('curl', ['--retry', '20', '--retry-delay', '1', '--retry-connrefused', '--max-time', '30', '-fsS', '-o', '/dev/null', `http://${HUB_HOST}:${HUB_PORT}/`], { stdio: 'inherit' });
      say(`Web UI rebuilt, restarted, and responding at http://${HUB_HOST}:${HUB_PORT}/`);
    } else {
      say('Web UI built; its service was inactive and remains stopped.');
    }
  } finally {
    if (wasActive && !uiServiceIsActive()) uiServiceStart();
  }
}

function serviceUninstall() {
  if (OS === 'Darwin') {
    spawnSync('launchctl', ['bootout', `gui/${process.getuid?.() ?? ''}/${LAUNCHD_LABEL}`], { stdio: 'ignore' });
    rmSync(LAUNCHD_PLIST, { force: true });
  } else {
    spawnSync('systemctl', ['--user', 'disable', '--now', 'meall-fleet-ui.service'], { stdio: 'ignore' });
    rmSync(UNIT_FILE, { force: true });
    spawnSync('systemctl', ['--user', 'daemon-reload'], { stdio: 'ignore' });
  }
  say(`Removed service unit; Fleet data in ${FLEET_HOME} was kept.`);
}

function serviceCommand(args) {
  const [action, ...rest] = args;
  switch (action) {
    case 'install': return serviceInstall();
    case 'update':
      if (rest.length && rest[0] !== '--if-installed') die('Usage: fleet service update [--if-installed]');
      return serviceUpdate(rest.includes('--if-installed'));
    case 'start': return uiServiceStart();
    case 'stop': return uiServiceStop();
    case 'restart': uiServiceStop(); return uiServiceStart();
    case 'status':
      if (OS === 'Darwin') {
        const r = spawnSync('launchctl', ['print', `gui/${process.getuid?.() ?? ''}/${LAUNCHD_LABEL}`], { encoding: 'utf8' });
        if (r.status !== 0) die('meall-fleet-ui is not loaded (no plist installed? run: fleet service install)');
        // No state line: stay silent and exit 0 (mirror of the old sed pipeline).
        const state = (r.stdout ?? '').split('\n').find((l) => l.includes('state = '));
        if (state) say(state.replace(/^.*state = /, ''));
      } else {
        run('systemctl', ['--user', 'status', 'meall-fleet-ui.service']);
      }
      return;
    case 'uninstall': return serviceUninstall();
    default: die(usage);
  }
}

// ---------------------------------------------------------------------------
// Component installs (formerly `setup <component>`).
// ---------------------------------------------------------------------------

export const COMPONENTS = ['ui', 'tui', 'network', 'docs', 'browser', 'packs'];

function installComponent(name) {
  switch (name) {
    case 'ui':
      if (uiServiceMatchesRoot()) return serviceUpdate(false);
      npm(['ci', '--no-audit', '--no-fund', '--loglevel=error'], { cwd: join(ROOT, 'apps', 'fleet-web') });
      return npm(['run', 'build'], { cwd: join(ROOT, 'apps', 'fleet-web') });
    case 'network': return npm(['ci'], { cwd: join(ROOT, 'apps', 'fleet-sdk') });
    case 'tui': return npm(['ci'], { cwd: join(ROOT, 'apps', 'fleet-tui') });
    case 'browser': return npm(['ci', '--no-audit', '--no-fund'], { cwd: join(ROOT, 'apps', 'fleet-browser-bridge') });
    case 'packs': {
      for (const pack of readdirSync(join(ROOT, 'packs'), { withFileTypes: true })) {
        if (!pack.isDirectory()) continue;
        const dir = join(ROOT, 'packs', pack.name);
        if (existsSync(join(dir, 'package.json'))) {
          npm(['ci', '--prefix', dir, '--ignore-scripts', '--no-audit', '--no-fund', '--loglevel=error']);
        }
      }
      return npm(['--prefix', join(ROOT, 'apps', 'fleet-backend'), 'run', 'pack:bundle']);
    }
    case 'docs': return installDocs();
    default: die(usage);
  }
}


function installDocs() {
  if (spawnSync('sh', ['-c', 'command -v python3'], { encoding: 'utf8' }).status !== 0) {
    die('Python 3 is required to set up the documentation environment.');
  }
  const venv = join(ROOT, '.venv-docs');
  if (!existsSync(join(venv, 'bin', 'python'))) {
    run('python3', ['-m', 'venv', venv]);
  }
  say('Installing Zensical requirements into .venv-docs...');
  run(join(venv, 'bin', 'python'), ['-m', 'pip', 'install', '-r', join(ROOT, 'docs', 'requirements.txt')]);
}

// ---------------------------------------------------------------------------
// install / uninstall orchestration.
// ---------------------------------------------------------------------------

export function parseInstallArgs(args) {
  let name = null; let component = null;
  const rest = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === 'all') continue;
    if (a === '--name') { name = args[++i] ?? die('--name needs a value'); continue; }
    if (a === '--help' || a === '-h') { say(usage); process.exit(0); }
    rest.push(a);
  }
  if (rest.length === 1) component = rest[0];
  else if (rest.length > 1) die(usage);
  if (component && !COMPONENTS.includes(component)) die(usage);
  return { name, component };
}

function assertSupportedOs() {
  if (OS === 'Linux' && spawnSync('sh', ['-c', 'command -v systemctl'], { stdio: 'ignore' }).status !== 0) {
    die('A full Fleet install on Linux requires systemd; macOS is also supported.');
  }
  if (OS !== 'Linux' && OS !== 'Darwin') die(`A full Fleet install supports Linux with systemd and macOS; ${OS} is not supported.`);
}

function installCommand(args) {
  const { name, component } = parseInstallArgs(args);
  if (component) return installComponent(component);
  assertSupportedOs();
  if (uiServiceInstalled() && !uiServiceMatchesRoot()) {
    die('A Web UI service from another checkout is installed; refusing to replace it.');
  }
  const invokeDir = process.env.FLEET_INVOKE_DIR ?? process.cwd();
  process.env.FLEET_INVOKE_DIR = ROOT;
  for (const c of COMPONENTS.filter((x) => x !== 'docs' && x !== 'browser')) installComponent(c);
  process.env.FLEET_INVOKE_DIR = invokeDir;
  // Local core device.
  netTool(['device', 'ensure-local', ...(name ? ['--name', name] : [])]);
  serviceInstall();
  uiServiceStart();
  say(`MeAll Fleet installed. UI: http://${HUB_HOST}:${HUB_PORT}/`);
}

function uninstallCommand(args) {
  let name = null; let purge = false;
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--name') name = args[++i] ?? die('--name needs a value');
    else if (a === '--purge') purge = true;
    else if (a === '--help' || a === '-h') { say(usage); process.exit(0); }
    else die(usage);
  }
  if (purge) {
    process.stdout.write('This permanently removes Fleet data and the checkout network file. Type PURGE to continue: ');
    const buf = Buffer.alloc(64);
    const n = readSync(0, buf, 0, 64, null);
    if (buf.subarray(0, n).toString('utf8').trim() !== 'PURGE') die('Cancelled.');
  }
  const wasActive = uiServiceMatchesRoot() && uiServiceIsActive();
  if (wasActive) uiServiceStop();
  try {
    if (uiServiceInstalled() && !uiServiceMatchesRoot()) {
      die('A Web UI service from another checkout is installed; refusing to remove it.');
    }
    netTool(['device', 'remove-local', ...(name ? ['--name', name] : []), ...(purge ? ['--purge'] : [])]);
    if (OS !== 'Darwin' && existsSync('/etc/systemd/system/meall-fleet-backend.service')) {
      die('A local core service remains but is not tracked by the selected local device; refusing to remove dependencies.');
    }
    if (uiServiceMatchesRoot()) serviceUninstall();
  } finally {
    if (wasActive) uiServiceStart();
  }
  for (const dir of ['apps/fleet-backend', 'apps/fleet-sdk', 'apps/fleet-tui', 'apps/fleet-web', 'apps/fleet-browser-bridge']) {
    rmSync(join(ROOT, dir, 'node_modules'), { recursive: true, force: true });
  }
  rmSync(join(ROOT, 'apps/fleet-web/apps/fleet-web-fe/dist'), { recursive: true, force: true });
  rmSync(join(ROOT, '.venv-docs'), { recursive: true, force: true });
  rmSync(join(ROOT, 'site'), { recursive: true, force: true });
  rmSync(join(ROOT, '.cache'), { recursive: true, force: true });
  if (purge) {
    rmSync(FLEET_HOME, { recursive: true, force: true });
    rmSync(join(ROOT, 'fleet-network.yaml'), { force: true });
    say('Local Fleet components removed. Source checkout retained; local data and network config purged.');
  } else {
    say('Local Fleet components removed. Source checkout, data, and network config retained.');
  }
}


// ---------------------------------------------------------------------------
// Delegating commands.
// ---------------------------------------------------------------------------

function netTool(args, { silent = false } = {}) {
  if (!existsSync(join(ROOT, 'apps/fleet-sdk/node_modules/.bin/tsx'))) {
    die('Fleet network tools are not installed. Run: ./fleet install network');
  }
  process.env.FLEET_INVOKE_DIR = process.env.FLEET_INVOKE_DIR ?? process.cwd();
  // `core` subcommands may emit JSON on stdout; --silent keeps npm's banner off it.
  const npmArgs = silent ? ['--silent', 'run', 'net', '--', ...args] : ['run', 'net', '--', ...args];
  npm(npmArgs, { cwd: join(ROOT, 'apps', 'fleet-sdk') });
}

function uiForeground() {
  npm(['start'], { cwd: join(ROOT, 'apps', 'fleet-web') });
  process.exit(0); // npm start runs until interrupted; spawnSync already inherited
}

function tui(args) {
  run('node', [join(ROOT, 'apps/fleet-tui/bin/fleet-tui.mjs'), ...args]);
}

const PACK_SCRIPTS = { build: 'build-pack.ts', validate: 'validate-pack.ts', validator: 'build-pack-validator.ts', 'bundle-install': 'bundle-install.ts' };

function packCommand(args) {
  const script = PACK_SCRIPTS[args[0]];
  if (!script) die(usage);
  const tsx = join(ROOT, 'apps/fleet-backend/node_modules/.bin/tsx');
  if (!existsSync(tsx)) die('Pack authoring dependencies are missing. Run: npm --prefix apps/fleet-backend ci');
  run('node', [tsx, join(ROOT, 'apps/fleet-backend/scripts', script), ...args.slice(1)]);
}

function browserCommand(args) {
  if (!existsSync(join(ROOT, 'apps/fleet-browser-bridge/node_modules'))) {
    die('Browser bridge dependencies are missing. Run: ./fleet install browser');
  }
  npm(['--silent', '--prefix', join(ROOT, 'apps/fleet-browser-bridge'), 'start', '--', ...args]);
}

function docsCommand(args) {
  const venv = join(ROOT, '.venv-docs');
  if (!existsSync(join(venv, 'bin', 'zensical'))) installDocs();
  if (args[0] === '--check') {
    if (args.length !== 1) die('Usage: fleet docs --check');
    run(join(venv, 'bin', 'zensical'), ['build', '--strict']);
    run(join(venv, 'bin', 'python'), [join(ROOT, 'scripts', 'check-docs.py')]);
    return;
  }
  run(join(venv, 'bin', 'zensical'), ['serve', ...args]);
}

function statusPretty() {
  const res = spawnSync('curl', ['-fsS', `http://${HUB_HOST}:${HUB_PORT}/api/network`], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (res.status !== 0) die(`Could not reach the hub at http://${HUB_HOST}:${HUB_PORT}/ (is it running?).`);
  const n = JSON.parse(res.stdout);
  const ds = n.devices ?? [];
  say(`MeAll Fleet · ${ds.length} device${ds.length === 1 ? '' : 's'}`);
  if (!ds.length) { say('  No devices configured.'); return; }
  const w = Math.max(6, ...ds.map((d) => d.id.length));
  for (const d of ds) {
    const sessions = d.tree?.sessions ?? [];
    const agents = sessions.flatMap((x) => x.agents ?? []);
    const busy = sessions.filter((x) => x.busy).length;
    say(`  ${d.status === 'online' ? '●' : '○'} ${d.id.padEnd(w)}  ${(d.status ?? 'unknown').padEnd(12)} ${d.name}`);
    say(`    ${d.url} · ${sessions.length} sessions · ${agents.length} agents · ${busy} busy · ${d.info?.models?.length ?? 0} models`);
    if (d.error) say(`    ${d.error}`);
  }
}

function statusCommand(args) {
  if (args[0] === '--json') {
    const res = spawnSync('curl', ['-fsS', `http://${HUB_HOST}:${HUB_PORT}/api/network`], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    if (res.status !== 0) die(`Could not reach the hub at http://${HUB_HOST}:${HUB_PORT}/ (is it running?).`);
    process.stdout.write(res.stdout + '\n');
    return;
  }
  if (args.length) die('Usage: fleet status [--json]');
  statusPretty();
}

// ---------------------------------------------------------------------------
// Dispatch.
// ---------------------------------------------------------------------------

export function dispatch(argv) {
  const [command, ...rest] = argv;
  switch (command ?? 'help') {
    case 'help': case '--help': case '-h': say(usage); return;
    case 'install': return installCommand(rest);
    case 'uninstall': return uninstallCommand(rest);
    case 'ui': return uiForeground();
    case 'tui': return tui(rest);
    case 'docs': return docsCommand(rest);
    case 'status': return statusCommand(rest);
    case 'pack': return packCommand(rest);
    case 'browser': return browserCommand(rest);
    case 'service': return serviceCommand(rest);
    case 'device': case 'network': return netTool([command, ...rest]);
    case 'core': {
      const action = rest[0];
      if (action === 'pack') return netTool(['pack', ...rest.slice(1)]);
      // login/providers/status: keep the subcommand word — the net tool expects
      // `core providers TARGET ...` (the old launcher shifted once, not twice).
      if (action === 'login' || action === 'providers' || action === 'status') return netTool(['core', ...rest], { silent: true });
      die(usage);
      return;
    }
    default: die(usage);
  }
}

import { realpathSync } from 'node:fs';
const invokedDirectly = (() => {
  try {
    return !!process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url);
  } catch {
    return false;
  }
})();
if (invokedDirectly) {
  try {
    dispatch(process.argv.slice(2));
  } catch (error) {
    if (error instanceof UsageError) {
      console.error(error.message);
      process.exit(2);
    }
    throw error;
  }
}
