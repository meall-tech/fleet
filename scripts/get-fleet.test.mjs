// Regression tests for issue #181: scripts/get-fleet.sh (the `curl | sh`
// bootstrap installer).
//
// Deliberately non-browser and fully offline: every test drives the real
// scripts/get-fleet.sh against a file:// mock of the GitHub API and release
// download URLs (the script's FLEET_RELEASES_API / FLEET_RELEASES_URL test
// seams), with temp FLEET_INSTALL_DIR, so no live service, real data or real
// github.com endpoint is ever touched.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, existsSync, mkdirSync, copyFileSync, rmSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SCRIPT = join(ROOT, 'scripts', 'get-fleet.sh');
const TAG = 'v9.9.9-test';

// The fake "binary" records the argv it was invoked with so tests can assert
// what the installer handed off to `fleet install` / `fleet service update`.
const FAKE_BINARY = [
  '#!/bin/sh',
  'printf \'%s\\n\' "$0" >> "$RECORD_FILE"',
  'for a in "$@"; do printf \'%s\\n\' "$a" >> "$RECORD_FILE"; done',
  'echo "fake fleet $*"',
].join('\n');

function makeMock({ corruptBinary = false } = {}) {
  const dir = mkdtempSync('/tmp/fleet-getfleet-mock-');
  const apiDir = join(dir, 'api');
  const relDir = join(dir, 'releases', 'download', TAG);
  mkdirSync(apiDir, { recursive: true });
  mkdirSync(relDir, { recursive: true });
  writeFileSync(join(apiDir, 'latest'), JSON.stringify({ tag_name: TAG }));
  const binaryBody = Buffer.from(FAKE_BINARY + '\n');
  writeFileSync(join(relDir, 'fleet-linux-x64'), binaryBody, { mode: 0o755 });
  let sum = createHash('sha256').update(binaryBody).digest('hex');
  if (corruptBinary) {
    // flip the binary so the checksum no longer matches, but keep SUMS intact
    writeFileSync(join(relDir, 'fleet-linux-x64'), Buffer.concat([binaryBody, Buffer.from('# tampered\n')]), { mode: 0o755 });
  }
  writeFileSync(join(relDir, 'SHA256SUMS'), `${sum}  fleet-linux-x64\n${'b'.repeat(64)}  fleet-darwin-arm64\n`);
  return { dir, api: `file://${apiDir}`, releases: `file://${join(dir, 'releases')}` };
}

function run({ mock, args = [], env = {}, recordFile, installDir = mkdtempSync('/tmp/fleet-getfleet-install-') }) {
  const result = spawnSync('sh', [SCRIPT, ...args], {
    env: {
      ...process.env,
      FLEET_RELEASES_API: mock.api,
      FLEET_RELEASES_URL: mock.releases,
      FLEET_INSTALL_DIR: installDir,
      FLEET_SKIP_UPDATE: '0',
      RECORD_FILE: recordFile ?? join(installDir, 'record.log'),
      HOME: installDir, // never touch the operator's real ~/.local/bin
      ...env,
    },
    encoding: 'utf8',
    timeout: 120_000,
  });
  return { ...result, installDir };
}

const installedBinary = (installDir) => join(installDir, 'fleet');
const readRecord = (installDir) => (existsSync(join(installDir, 'record.log')) ? readFileSync(join(installDir, 'record.log'), 'utf8').split('\n').filter(Boolean) : []);

test('happy path: downloads, verifies, installs, service update, hands off to fleet install', () => {
  const mock = makeMock();
  const r = run({ mock });
  assert.equal(r.status, 0, `stderr: ${r.stderr}\nstdout: ${r.stdout}`);
  const bin = installedBinary(r.installDir);
  assert.ok(existsSync(bin), 'binary installed at $FLEET_INSTALL_DIR/fleet');
  assert.ok(readFileSync(bin, 'utf8').includes('fake fleet'), 'installed file is the verified binary');
  const record = readRecord(r.installDir);
  // upgrade step runs the binary's own service update (twice: hub + core)
  assert.deepEqual(record.slice(0, 9), [bin, 'service', 'update', '--if-installed', bin, 'service', 'core', 'update', '--if-installed']);
  // handoff reaches `fleet install` with no extra flags by default
  assert.deepEqual(record.slice(-2), [bin, 'install']);
  assert.ok(r.stdout.includes('checksum verified'), 'checksum verification is reported');
  assert.ok(r.stdout.includes(TAG), 'resolved tag is reported');
  assert.ok(r.stderr.includes('not on your PATH'), 'PATH warning shown (temp dir is never on PATH)');
});

test('checksum mismatch: refuses before executing or installing anything', () => {
  const mock = makeMock({ corruptBinary: true });
  const r = run({ mock });
  assert.notEqual(r.status, 0);
  assert.ok(r.stderr.includes('checksum mismatch'), `stderr: ${r.stderr}`);
  assert.ok(!existsSync(installedBinary(r.installDir)), 'nothing was installed');
  assert.equal(readRecord(r.installDir).length, 0, 'nothing downloaded was ever executed');
  assert.ok(r.stderr.length > 0 && !r.stderr.includes('at '), 'human message, no stack trace');
});

test('unsupported architecture is refused with a clear message', () => {
  const mock = makeMock();
  // shim uname to report an unsupported arch
  const binDir = mkdtempSync('/tmp/fleet-getfleet-uname-');
  const uname = join(binDir, 'uname');
  writeFileSync(uname, '#!/bin/sh\n[ "$1" = "-s" ] && { echo Linux; exit 0; }; echo s390x\n', { mode: 0o755 });
  const r = run({ mock, env: { PATH: `${binDir}:${process.env.PATH}` } });
  assert.notEqual(r.status, 0);
  assert.ok(r.stderr.includes('unsupported architecture'), `stderr: ${r.stderr}`);
  assert.ok(!existsSync(installedBinary(r.installDir)));
});

test('unsupported OS is refused with a clear message', () => {
  const mock = makeMock();
  const binDir = mkdtempSync('/tmp/fleet-getfleet-uname-');
  writeFileSync(join(binDir, 'uname'), '#!/bin/sh\n[ "$1" = "-s" ] && { echo FreeBSD; exit 0; }; echo x86_64\n', { mode: 0o755 });
  const r = run({ mock, env: { PATH: `${binDir}:${process.env.PATH}` } });
  assert.notEqual(r.status, 0);
  assert.ok(r.stderr.includes('unsupported OS'), `stderr: ${r.stderr}`);
});

test('--no-setup installs the binary and skips the fleet install handoff', () => {
  const mock = makeMock();
  const r = run({ mock, args: ['--no-setup'] });
  assert.equal(r.status, 0, `stderr: ${r.stderr}`);
  assert.ok(existsSync(installedBinary(r.installDir)));
  assert.deepEqual(readRecord(r.installDir).filter((l) => l === 'install'), [], 'no handoff');
  assert.ok(r.stdout.includes('--no-setup'));
});

test('--core-only maps to fleet install --core', () => {
  const mock = makeMock();
  const r = run({ mock, args: ['--core-only'] });
  assert.equal(r.status, 0, `stderr: ${r.stderr}`);
  const record = readRecord(r.installDir);
  assert.deepEqual(record.slice(-2), ['install', '--core'], `record: ${record.join(' | ')}`);
});

test('--help prints usage and exits 0 without touching the network', () => {
  const r = spawnSync('sh', [SCRIPT, '--help'], { encoding: 'utf8', env: { ...process.env } });
  assert.equal(r.status, 0);
  assert.ok(r.stdout.includes('Usage: get-fleet.sh'));
  assert.ok(r.stdout.includes('--core-only'));
});

test('upgrade path: existing binary is backed up as fleet.bak-<timestamp> and reported', () => {
  const mock = makeMock();
  // pre-existing binary at the install target (previous fleet version)
  const installDir = mkdtempSync('/tmp/fleet-getfleet-install-');
  writeFileSync(join(installDir, 'fleet'), '#!/bin/sh\necho old fleet\n', { mode: 0o755 });
  const r = run({ mock, recordFile: join(installDir, 'record.log'), installDir });
  r.installDir = installDir;
  assert.equal(r.status, 0, `stderr: ${r.stderr}\nstdout: ${r.stdout}`);
  const backups = readdirSync(r.installDir).filter((f) => /^fleet\.bak-\d{14}$/.test(f));
  assert.equal(backups.length, 1, `one timestamped backup in ${r.installDir}: ${backups.join(',')}`);
  assert.equal(readFileSync(join(r.installDir, backups[0]), 'utf8').length > 0, true, 'backup holds the previous binary');
  assert.ok(r.stdout.includes('backed up'), 'upgrade is reported');
});

test('version pinning: first arg selects a non-latest release (404 -> human failure)', () => {
  const mock = makeMock();
  const r = run({ mock, args: ['v0.0.0-missing'] });
  assert.notEqual(r.status, 0);
  assert.ok(r.stderr.includes('could not download'), `stderr: ${r.stderr}`);
  assert.ok(r.stderr.includes('releases for available versions'));
});

test('missing asset in SHA256SUMS is refused', () => {
  const mock = makeMock();
  // strip the linux-x64 line from the SUMS file
  const sums = join(mock.dir, 'releases', 'download', TAG, 'SHA256SUMS');
  writeFileSync(sums, readFileSync(sums, 'utf8').split('\n').filter((l) => !l.endsWith('fleet-linux-x64')).join('\n'));
  const r = run({ mock });
  assert.notEqual(r.status, 0);
  assert.ok(r.stderr.includes('not listed in'), `stderr: ${r.stderr}`);
  assert.ok(!existsSync(installedBinary(r.installDir)));
});

for (const args of [["--core-only", TAG], [TAG, "--core-only"], ["--version", TAG, "--core-only"]]) {
  test(`combined installer flags and explicit version: ${args.join(" ")}`, () => {
    const r = run({ mock: makeMock(), args, env: { FLEET_INSTALL_VERSION: "v-invalid-env" } });
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(readRecord(r.installDir).slice(-3), [installedBinary(r.installDir), "install", "--core"]);
  });
}

test("combined no-setup and core-only skips all execution", () => {
  const r = run({ mock: makeMock(), args: ["--core-only", "--no-setup", TAG] });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(readRecord(r.installDir), []);
});

for (const args of [["--version"], ["--version", "--core-only"], [TAG, TAG], ["--core-only", "--unknown"]]) {
  test(`invalid installer arguments fail before downloading: ${args.join(" ")}`, () => {
    const r = run({ mock: makeMock(), args });
    assert.notEqual(r.status, 0);
    assert.equal(existsSync(installedBinary(r.installDir)), false);
    assert.deepEqual(readRecord(r.installDir), []);
  });
}
