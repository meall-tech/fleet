// Regression tests for scripts/fleet.mjs — the checkout dispatcher behind the
// thin ./fleet shim. Deliberately offline: only pure functions and argument
// parsing are exercised; nothing spawns npm, touches real services, or writes
// outside a temp dir. Run with: node --test scripts/fleet.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import { dispatch, parseInstallArgs, uiUnitText, uiPlistText, COMPONENTS, UsageError } from './fleet.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

test('COMPONENTS covers every previously-supported setup target', () => {
  assert.deepEqual([...COMPONENTS].sort(), ['browser', 'docs', 'network', 'packs', 'tui', 'ui']);
});

test('parseInstallArgs: full install, --name, and component selection', () => {
  assert.deepEqual(parseInstallArgs([]), { name: null, component: null });
  assert.deepEqual(parseInstallArgs(['all']), { name: null, component: null });
  assert.deepEqual(parseInstallArgs(['all', '--name', 'workstation']), { name: 'workstation', component: null });
  assert.deepEqual(parseInstallArgs(['ui']), { name: null, component: 'ui' });
  assert.deepEqual(parseInstallArgs(['network']), { name: null, component: 'network' });
});

test('parseInstallArgs rejects unknown components and extra arguments', () => {
  assert.throws(() => parseInstallArgs(['deploy']), /Usage/);
  assert.throws(() => parseInstallArgs(['ui', 'tui']), /Usage/);
  assert.throws(() => parseInstallArgs(['--name']), /needs a value/);
});

test('uiUnitText is byte-compatible with the previous launcher output', () => {
  const text = uiUnitText();
  const expected = [
    '[Unit]',
    'Description=MeAll Fleet local UI hub',
    'After=network.target',
    '',
    '[Service]',
    'Type=simple',
    `WorkingDirectory=${ROOT}/apps/fleet-web`,
    `Environment=FLEET_HOME=${process.env.FLEET_HOME ?? join(process.env.XDG_DATA_HOME ?? join(process.env.HOME ?? '', '.local/share'), 'meall-fleet')}`,
    `Environment=FLEET_HUB_HOST=${process.env.FLEET_HUB_HOST ?? '127.0.0.1'}`,
    `Environment=FLEET_HUB_PORT=${process.env.FLEET_HUB_PORT ?? '14781'}`,
    `ExecStart=${ROOT}/fleet ui`,
    'Restart=on-failure',
    'RestartSec=3',
    '',
    '[Install]',
    'WantedBy=default.target',
    '',
  ].join('\n');
  assert.equal(text, expected);
});

test('uiPlistText fills every template placeholder', () => {
  const tpl = readFileSync(join(ROOT, 'apps', 'fleet-web', 'deploy', 'fleet-ui.plist'), 'utf8');
  assert.ok(tpl.includes('__LABEL__'));
  const text = uiPlistText('/usr/bin/node', '/usr/bin:/bin');
  assert.ok(!text.includes('__'), 'unfilled placeholder remains');
  assert.ok(text.includes('meall-fleet-ui'));
  assert.ok(text.includes('/usr/bin/node'));
});

test('dispatch: unknown command reports a usage error', () => {
  assert.throws(() => dispatch(['frobnicate']), (e) => e instanceof UsageError && e.message.includes('Usage: fleet COMMAND'));
});

test('dispatch: help exits cleanly with usage', () => {
  const lines = [];
  const origOut = process.stdout.write.bind(process.stdout);
  process.stdout.write = (s) => { lines.push(String(s)); return true; };
  dispatch(['help']);
  process.stdout.write = origOut;
  assert.ok(lines.join('').includes('Usage: fleet COMMAND'));
});
