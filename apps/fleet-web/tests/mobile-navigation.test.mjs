import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const css = readFileSync(new URL('../apps/fleet-web-fe/src/mobile.css', import.meta.url), 'utf8');
const rules = css.slice(css.indexOf('/* Let the entire navigation/options strip'));
test('mobile navigation scrolls without scrollbars and retains full labels', () => {
  assert.match(rules, /@media \(max-width: 760px\)/);
  for (const text of ['.chat-header .lineage-toolbar', '.inspector > .inspector-tabs', 'overflow-x: auto', 'scrollbar-width: none', '-ms-overflow-style: none', '::-webkit-scrollbar', 'flex-shrink: 0', 'max-width: none', 'text-overflow: clip']) assert.ok(rules.includes(text), text);
  assert.ok(!rules.includes('touch-action: none'));
});
test('network stylesheet has balanced blocks', () => {
  const network = readFileSync(new URL('../apps/fleet-web-fe/src/network.css', import.meta.url), 'utf8');
  assert.equal((network.match(/{/g)||[]).length, (network.match(/}/g)||[]).length);
});
