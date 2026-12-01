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
