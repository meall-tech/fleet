#!/usr/bin/env node
// Regression checks for the ./fleet launcher service paths (issue #138).
// Runs the launcher with fake uname/systemctl/launchctl/PlistBuddy in a
// disposable HOME; it never touches real services. Non-browser, dependency-free.
// Run with: node scripts/check-launcher-services.mjs
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, mkdirSync, writeFileSync, readFileSync, existsSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const launcher = join(root, 'fleet');
let failures = 0;
const check = (name, ok, detail = '') => {
  if (ok) console.log(`ok   ${name}`);
  else { console.error(`FAIL ${name}${detail ? `: ${detail}` : ''}`); failures += 1; }
};

function sandbox() {
  const home = mkdtempSync(join(tmpdir(), 'fleet-launcher-'));
  const bin = join(home, 'bin');
  mkdirSync(bin);
  const stub = (name, body) => { writeFileSync(join(bin, name), body, { mode: 0o755 }); };
  const log = (name) => `#!/bin/sh\necho "$name $*" >> "$SANDBOX_LOG"\nexit 0\n`;
  stub('uname', '#!/bin/sh\nshift 0; echo "$FAKE_OS"\n');
  stub('systemctl', '#!/bin/sh\necho "systemctl $*" >> "$SANDBOX_LOG"\nexit 0\n');
  stub('launchctl', '#!/bin/sh\necho "launchctl $*" >> "$SANDBOX_LOG"\ncase "$1" in print) echo "  state = running";; esac\nexit 0\n');
  stub('PlistBuddy', '#!/bin/sh\nkey=""; for a in "$@"; do case "$a" in Print:*) key="$a";; esac; done\n'
    + 'if [ "$key" = "Print::WorkingDirectory" ] || [ "$key" = "Print :WorkingDirectory" ]; then\n'
    + '  grep -m1 "<key>WorkingDirectory</key>" -A1 "$PLIST_FILE" | sed -n "s/^ *<string>\\(.*\\)<\\/string>/\\1/p"\nfi\nexit 0\n');
  stub('id', '#!/bin/sh\necho 501\n');
  symlinkSync(process.execPath, join(bin, 'node'));
  return { home, bin, log: join(home, 'calls.log') };
}

function run(env, home, bin, log, args) {
  const r = spawnSync('sh', [launcher, ...args], {
    cwd: root,
    encoding: 'utf8',
    env: {
      ...env,
      HOME: home,
      PATH: `${bin}:/usr/bin:/bin`,
      SANDBOX_LOG: log,
      PLIST_FILE: join(home, 'Library/LaunchAgents/meall-fleet-ui.plist'),
      FLEET_HOME: join(home, 'fleet-home'),
      FLEET_HUB_HOST: '127.0.0.1',
      FLEET_HUB_PORT: '14781',
    },
  });
  return { status: r.status, stdout: r.stdout || '', stderr: r.stderr || '' };
}

const APP = join(root, 'apps/fleet-web');

// --- macOS launchd path ---
{
  const { home, bin, log } = sandbox();
  const env = { FAKE_OS: 'Darwin' };
  let r = run(env, home, bin, log, ['service', 'install']);
  const plist = join(home, 'Library/LaunchAgents/meall-fleet-ui.plist');
  check('darwin: service install exits 0', r.status === 0, r.stderr);
  check('darwin: LaunchAgent plist written', existsSync(plist));
  if (existsSync(plist)) {
    const text = readFileSync(plist, 'utf8');
    check('darwin: plist label', text.includes('<string>meall-fleet-ui</string>'));
    check('darwin: plist node path', text.includes(`<string>${join(bin, 'node')}</string>`));
    check('darwin: plist working dir', text.includes(`<string>${APP}</string>`));
    check('darwin: plist hub port', text.includes('<string>14781</string>'));
    check('darwin: plist keeps hub alive', text.includes('<key>KeepAlive</key>'));
    check('darwin: plist has no systemd leftovers', !text.includes('__'), 'unfilled placeholder');
  }
  r = run(env, home, bin, log, ['service', 'status']);
  check('darwin: service status reports launchd state', r.status === 0 && r.stdout.includes('running'), r.stderr || r.stdout);
  r = run(env, home, bin, log, ['service', 'stop']);
  check('darwin: service stop bootouts the agent', r.status === 0);
  r = run(env, home, bin, log, ['service', 'uninstall']);
  check('darwin: service uninstall removes the plist', r.status === 0 && !existsSync(plist));
  rmSync(home, { recursive: true, force: true });
}

// --- macOS: a failing launchctl must surface the intended 'not loaded' error ---
// Regression guard: the old one-line pipeline `launchctl print ... | sed ... || { ... }`
// silently exited 0 because the pipeline status was sed's, not launchctl's.
{
  const { home, bin, log } = sandbox();
  const env = { FAKE_OS: 'Darwin' };
  writeFileSync(join(bin, 'launchctl'), '#!/bin/sh\necho "launchctl failing" >> "$SANDBOX_LOG"\nexit 1\n', { mode: 0o755 });
  let r = run(env, home, bin, log, ['service', 'status']);
  check('darwin: failing launchctl makes status exit non-zero', r.status !== 0, `status=${r.status} stdout=${r.stdout.trim()}`);
  check('darwin: failing launchctl status prints the not-loaded error',
    r.stderr.includes('not loaded') && r.stderr.includes('fleet service install'), r.stderr.trim());
  // A succeeding launchctl that prints no state line must also not be mistaken for OK output.
  writeFileSync(join(bin, 'launchctl'), '#!/bin/sh\necho "launchctl print empty" >> "$SANDBOX_LOG"\nexit 0\n', { mode: 0o755 });
  r = run(env, home, bin, log, ['service', 'status']);
  check('darwin: status with no state line exits 0 silently', r.status === 0 && r.stdout.trim() === '', r.stderr.trim());
  rmSync(home, { recursive: true, force: true });
}

// --- Linux systemd path must stay byte-for-byte unchanged ---
{
  const { home, bin, log } = sandbox();
  const env = { FAKE_OS: 'Linux' };
  let r = run(env, home, bin, log, ['service', 'install']);
  const unit = join(home, '.config/systemd/user/meall-fleet-ui.service');
  check('linux: service install exits 0', r.status === 0, r.stderr);
  check('linux: user unit written', existsSync(unit));
  if (existsSync(unit)) {
    const text = readFileSync(unit, 'utf8');
    const expected = `[Unit]
Description=MeAll Fleet local UI hub
After=network.target

[Service]
Type=simple
WorkingDirectory=${APP}
Environment=FLEET_HOME=${join(home, 'fleet-home')}
Environment=FLEET_HUB_HOST=127.0.0.1
Environment=FLEET_HUB_PORT=14781
ExecStart=${launcher} ui
Restart=on-failure
RestartSec=3

[Install]
WantedBy=default.target
`;
    check('linux: unit file content unchanged', text === expected, text);
  }
  check('linux: install enables the unit', readFileSync(log, 'utf8').includes('systemctl --user daemon-reload'));
  r = run(env, home, bin, log, ['service', 'stop']);
  check('linux: service stop uses systemctl', r.status === 0 && readFileSync(log, 'utf8').includes('systemctl --user stop'));
  rmSync(home, { recursive: true, force: true });
}

// --- install platform gate ---
{
  const { home, bin, log } = sandbox();
  const r = run({ FAKE_OS: 'Windows_NT' }, home, bin, log, ['install', 'all']);
  check('other platforms: install all refuses with a clear error',
    r.status !== 0 && r.stderr.includes('not supported'), r.stderr.trim());
  rmSync(home, { recursive: true, force: true });
}

if (failures) { console.error(`\n${failures} launcher check(s) failed`); process.exit(1); }
console.log('\nall launcher service checks passed');
