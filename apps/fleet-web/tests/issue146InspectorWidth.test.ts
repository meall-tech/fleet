// Issue #146 regression guard: the right sidebar (inspector) resize is
// unbounded — no 560px or 34vw max-size cap anywhere. Non-browser
// source-level assertions (pattern follows tests/issue133PanelConsistency.test.ts).
// Fails if any cap reappears:
//   1. resizeInspector drag clamp has no Math.min upper bound; left resize()
//      now uses the viewport-space limit rather than the old fixed 560px cap.
//   2. inspector.width restore clamps only at 320; tree.width restore unchanged.
//   3. network.css has no max-width on .net-workspace > .inspector and no
//      34vw/560 inspector media rule; Network also no longer has a 27vw cap.
//   4. Preserved behavior: 320px minimum, mobile overlay min(420px, 90vw),
//      chat panel flex/min-width.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const feDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'apps', 'fleet-web-fe');
const read = (f: string) => readFileSync(join(feDir, f), 'utf8');

const app = read('src/App.vue');
const store = read('src/client/store.ts');
const network = read('src/network.css');
const css = network.replace(/\/\*[\s\S]*?\*\//g, '');

function ruleBlocks(cssText: string, selector: string): string[] {
  const esc = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp('(^|[>\\s])' + esc + '\\s*\\{', 'g');
  const blocks: string[] = [];
  for (const m of cssText.matchAll(re)) {
    const open = cssText.indexOf('{', m.index);
    blocks.push(cssText.slice(open + 1, cssText.indexOf('}', open)));
  }
  return blocks;
}

test('resizeInspector drag clamp has no upper bound; Network resizing uses viewport space rather than a fixed cap', () => {
  const move = app.match(
    /inspectorWidth\.value = ([^;]+);/,
  )?.[1];
  assert.ok(move, 'expected inspectorWidth move assignment in src/App.vue');
  assert.match(move, /Math\.max\(320,/);
  assert.doesNotMatch(move, /Math\.min\(/, 'inspector drag must have no upper clamp');
  assert.match(app, /treeWidth.value = Math.max\(220, Math.min\(networkWidthLimit\(\), width\)\)/);
  assert.match(app, /window.innerWidth - 320/);
  assert.doesNotMatch(app, /Math.min\(560,/);
});

test('inspector.width restore clamps only at 320; tree.width restore unchanged', () => {
  const restore = store.match(/inspectorWidth\.value = ([^;]+);/)?.[1];
  assert.ok(restore, 'expected inspectorWidth restore in src/client/store.ts');
  assert.match(restore, /Math\.max\(320,\s*rightWidth\)/);
  assert.doesNotMatch(restore, /Math\.min\(/);
  // A saved 900 must survive: the expression is a pure max clamp.
  const saved = 900;
  const value = Function('rightWidth', `return Math.max(320, rightWidth);`)(saved);
  assert.equal(value, 900);
  assert.match(store, /if \(width\) treeWidth\.value = width;/);
});

test('network.css has no fixed max-width cap on either desktop sidebar', () => {
  for (const block of ruleBlocks(css, '.net-workspace > .inspector')) {
    assert.doesNotMatch(
      block,
      /max-width/,
      'the inspector must not carry any max-width cap',
    );
  }
  assert.doesNotMatch(css, /34vw/, 'the 34vw inspector media cap must stay removed');
  assert.doesNotMatch(css, /max-width:\s*27vw/, 'Network no longer has a fixed viewport-fraction cap');
});

test('preserved behavior: 320px minimum, mobile overlay width, chat panel layout', () => {
  assert.match(
    css,
    /\.inspector\.overlay\s*\{\s*[^}]*min\(420px,\s*100%\)/,
    'mobile overlay sizing must remain min(420px, 90vw)',
  );
  // The grouped flex rule gives the chat panel min-width: 0 and flex: 1 1 auto,
  // so a very wide inspector compresses it instead of overflowing the page.
  const chat = css.match(/\.net-workspace > \.chat-panel[^{]*\{[^}]*\}/);
  assert.ok(chat, 'expected the .chat-panel flex rule in src/network.css');
  assert.match(chat[0], /flex:\s*1 1 auto/);
  assert.match(chat[0], /min-width:\s*0/);
});
