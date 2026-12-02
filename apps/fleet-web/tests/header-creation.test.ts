import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const app = readFileSync(new URL('../apps/fleet-web-fe/src/App.vue', import.meta.url), 'utf8');
const css = readFileSync(new URL('../apps/fleet-web-fe/src/network.css', import.meta.url), 'utf8');
test('header creation actions retain handlers, availability and accessible disclosure', () => {
  assert.match(app, /aria-label="Create new session or agent"/);
  assert.match(app, /:aria-expanded="creationMenu"/);
  assert.match(app, /closeCreationMenu\(\); openNewSession\(\)/);
  assert.match(app, /:disabled="!selected \|\| !online \|\| creatingAgent"/);
  assert.match(app, /closeCreationMenu\(\); newAgent\(\)/);
  assert.match(app, /creationTrigger.value\?\.focus\(\)/);
  assert.match(app, /document.removeEventListener\("pointerdown", dismissCreationMenu\)/);
});
test('narrow dropdown is bounded to viewport gutters', () => {
  assert.match(css, /max-width: 480px[^}]+position: fixed; top: 60px; left: 12px; right: 12px; width: auto/s);
});
test('mobile conversation header does not reserve a second action row', () => {
  const mobile = readFileSync(new URL('../apps/fleet-web-fe/src/mobile.css', import.meta.url), 'utf8');
  assert.match(mobile, /\.chat-header \{ flex-wrap: nowrap; \}/);
  assert.match(mobile, /\.chat-header-actions \{ width: auto; flex: 0 0 auto; flex-wrap: nowrap; \}/);
});
test('mobile fork provenance and toolbar share the compact height budget', () => {
  const mobile = readFileSync(new URL('../apps/fleet-web-fe/src/mobile.css', import.meta.url), 'utf8');
  assert.match(mobile, /\.chat-header \.lineage-toolbar \.fleet-btn--icon \{ min-height: 24px; height: 24px; min-width: 24px;/);
  assert.match(mobile, /\.chat-header \.lineage-source \{ font-size: 12px; line-height: 16px;/);
});
