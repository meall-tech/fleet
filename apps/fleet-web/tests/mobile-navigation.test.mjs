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

test('each mobile scroll container receives overflow and scrollbar rules together', () => {
  const block = rules.match(/@media \(max-width: 760px\)\s*\{([\s\S]*)/)[1];
  const declarations = block.match(/\.chat-header \.lineage-toolbar,\s*\.inspector > \.inspector-tabs\s*\{([^}]*)\}/)[1];
  for (const property of ['overflow-x: auto', 'overflow-y: hidden', 'scrollbar-width: none', '-ms-overflow-style: none']) assert.ok(declarations.includes(property), property);
  assert.match(block, /\.chat-header \.lineage-toolbar::-webkit-scrollbar,\s*\.inspector > \.inspector-tabs::-webkit-scrollbar\s*\{ display: none; \}/);
});
test('desktop and unrelated styles remain identical to main', () => {
  // Baseline desktop rules must not acquire mobile-only overrides.
  const network = readFileSync(new URL('../apps/fleet-web-fe/src/network.css', import.meta.url), 'utf8');
  const crumbs = network.match(/\.crumbs\s*\{([^}]*)\}/)[1];
  assert.match(crumbs, /overflow-x: auto/);
  assert.match(crumbs, /scrollbar-width: thin/);
  assert.doesNotMatch(crumbs, /overflow: hidden/);
  const style = readFileSync(new URL('../apps/fleet-web-fe/src/style.css', import.meta.url), 'utf8');
  assert.doesNotMatch(style.match(/\.cwd-trail\s*\{([^}]*)\}/)[1], /scrollbar-width|overflow-x/);
});
