// Regression tests for issue #170: docs reconciliation after the post-fb82110
// main (pack upgrade drain/rollback #166/#167, failure isolation #166,
// scroll-up history #162/#163, bundle refresh #164/#165), the PWA app mark as
// docs logo, and the light-mode docs theme.
//
// Deliberately non-browser: every assertion is a static source check over the
// docs tree and mkdocs.yml, mirroring what `./fleet docs --check` builds.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = join(import.meta.dirname, '..');
const read = (rel) => readFileSync(join(ROOT, rel), 'utf8');

test('mkdocs.yml logo/favicon reference the transparent PWA app mark', () => {
  const mkdocs = read('mkdocs.yml');
  const refs = [...mkdocs.matchAll(/(logo|favicon):\s*assets\/([\w.-]+\.svg)/g)];
  assert.equal(refs.length, 2, 'logo and favicon must both be defined');
  const files = new Set(refs.map((m) => m[2]));
  assert.deepEqual([...files], ['fleet-mark.svg'], 'docs logo must be fleet-mark.svg');

  // Byte-identical to the canonical green PWA variant (single source of truth
  // in APP_ICON_FILES), and transparent: no opaque background rect.
  const canonical = read('apps/fleet-web/apps/fleet-web-fe/public/icons/fleet-network-green.svg');
  assert.equal(read('docs/assets/fleet-mark.svg'), canonical);
  assert.ok(!/<rect[^>]*fill=(?!["']?none)/i.test(canonical), 'app mark must not paint a background rect');
});

test('mkdocs.yml defines both schemes with toggle controls', () => {
  const palette = read('mkdocs.yml').split('palette:')[1] ?? '';
  for (const scheme of ['scheme: default', 'scheme: slate']) {
    assert.ok(palette.includes(scheme), palette, `palette must define ${scheme}`);
  }
  assert.ok((palette.match(/toggle:/g) ?? []).length >= 2, 'both schemes need toggle controls');
  assert.ok(palette.includes('icon: material/brightness-'), 'toggle entries need icons');
});

test('fleet.css has a light token block and no hardcoded scheme colors outside a scope', () => {
  const css = read('docs/stylesheets/fleet.css');
  assert.ok(css.includes('[data-md-color-scheme="default"]'), 'light token block must exist');
  assert.ok(/color-scheme:\s*light;/.test(css), 'light block must set color-scheme: light');
  const blocks = css.split(/(?=\[data-md-color-scheme=)/);
  const tokenBlocks = blocks.filter((b) => b.trimStart().startsWith('[data-md-color-scheme='));
  for (const name of ['--fleet-bg', '--fleet-surface', '--fleet-line', '--fleet-green', '--fleet-fg']) {
    assert.ok(tokenBlocks.every((b) => b.includes(name)), `token ${name} must exist in both scheme blocks`);
  }
  // Shared rules (outside token blocks) must not hardcode hex colors.
  const shared = blocks.filter((b) => !b.trimStart().startsWith('[data-md-color-scheme=')).join('\n');
  assert.ok(!/#[0-9a-fA-F]{3,8}\b/.test(shared), 'shared rules must use tokens, not hex colors');
});

test('packs.md has exactly one upgrade section covering the implemented drain flow', () => {
  const packs = read('docs/packs.md');
  const headings = packs.match(/^#{2,4} .*$/gm) ?? [];
  const upgradeHeadings = headings.filter((h) => /upgrad/i.test(h));
  assert.equal(upgradeHeadings.length, 1, JSON.stringify(upgradeHeadings));
  assert.ok(upgradeHeadings[0].includes('Upgrading an installed pack'));
  for (const fragment of [
    'already installed with different or unknown archive bytes',
    'FLEET_PACK_UPGRADE_DRAIN_TIMEOUT_MS',
    '10 minutes by default',
    'activation-level import of the backend entry',
    'rolls back byte-identically',
    'restored active with its work untouched',
    '--refresh',
    'stale proposal',
    'checkpoint migration',
  ]) assert.ok(packs.includes(fragment), `packs.md must contain: ${fragment}`);
});

test('extensions.md states non-replacing default and replacing --refresh', () => {
  const extensions = read('docs/extensions.md');
  assert.ok(extensions.includes('never replaces archives an operator already has'));
  assert.ok(extensions.includes('--refresh'));
});

test('cli-reference.md documents bundle-install and --refresh', () => {
  const cli = read('docs/cli-reference.md');
  assert.ok(cli.includes('./fleet core pack bundle-install TARGET [--bundle-dir DIR] [--refresh] [--json]'));
  assert.ok(cli.includes('--refresh'));
});

test('failure isolation is documented consistently across pages', () => {
  const troubleshooting = read('docs/troubleshooting.md');
  assert.ok(troubleshooting.includes('inactive due to error'));
  assert.ok(troubleshooting.includes('isolate'));
  assert.ok(troubleshooting.includes('core pack activate'));
  const packs = read('docs/packs.md');
  assert.ok(packs.includes('Failure is isolated per pack'));
  assert.ok(packs.includes('must never resume sessions without its definitions'));
  const agentAuthored = read('docs/agent-authored-packs.md');
  assert.ok(agentAuthored.includes('Failure is isolated per pack'));
  assert.ok(agentAuthored.includes('activation-level test'));
});

test('pack-development.md requires an activation-level backend-entry import test', () => {
  const packDev = read('docs/pack-development.md');
  assert.ok(packDev.includes('activation-level test that imports the backend entry'));
  assert.ok(packDev.includes('node:fs/promises'));
});

test('web-ui.md and api-reference.md document scroll-up history paging', () => {
  const webUi = read('docs/web-ui.md');
  for (const fragment of ['512 KB entry budget', 'scroll to the top', 'cursor-paged', 'retryable', 'deduplicate']) {
    assert.ok(new RegExp(fragment, 'i').test(webUi), `web-ui.md must contain: ${fragment}`);
  }
  const api = read('docs/api-reference.md');
  assert.ok(api.includes('cursor-paged') && api.includes('cursor=next'));
  const coreApi = read('docs/core-api.md');
  assert.ok(coreApi.includes('/v1/sessions/:s/agents/:a/entries'));
});

test('tui.md pack list mentions inactive-due-to-error failures', () => {
  assert.ok(read('docs/tui.md').includes('inactive due to error'));
});
