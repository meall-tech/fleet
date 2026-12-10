// Issue #133 regression guard: side-panel background/border consistency.
// Non-browser source-level CSS assertions (pattern follows
// tests/design-primitives.test.ts). Fails if any of the three properties
// introduced for #133 is reverted:
//   1. .tree-head carries border-bottom: 1px solid var(--line)
//   2. .inspector background is var(--panel) (was --surface-2)
//   3. .inspector .panel-rail background matches .inspector (var(--panel))
// Subheader colors must stay unchanged:
//   .inspector-tabs keeps --surface, .chat-header keeps --surface-2.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const feDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'apps', 'fleet-web-fe');
const read = (f: string) => readFileSync(join(feDir, f), 'utf8');

const network = read('src/network.css');
const style = read('src/style.css');
const mobile = read('src/mobile.css');

/** All declaration blocks of top-level rules whose selector ends in `selector`. */
function ruleBlocks(css: string, selector: string): string[] {
  const text = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const esc = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp('(^|[>\\s])' + esc + '\\s*\\{', 'g');
  const blocks: string[] = [];
  for (const m of text.matchAll(re)) {
    const open = text.indexOf('{', m.index);
    blocks.push(text.slice(open + 1, text.indexOf('}', open)));
  }
  return blocks;
}

test('.tree-head has the shared bottom hairline border', () => {
  const blocks = ruleBlocks(network, '.tree-head');
  assert.ok(blocks.length, 'expected a top-level .tree-head rule in src/network.css');
  for (const block of blocks) {
    if (block.includes('border-bottom') || blocks.length === 1) {
      assert.match(block, /border-bottom:\s*1px solid var\(--line\)/);
    }
  }
  // The rest of the sidebar keeps --panel so only the header line changes.
  const sidebar = ruleBlocks(network, '.network-sidebar').filter((b) => b.includes('background'));
  assert.ok(sidebar.length, 'expected .network-sidebar rule with a background');
  for (const block of sidebar) assert.match(block, /background:\s*var\(--panel\)/);
});

test('.inspector background is var(--panel), matching the chat panel', () => {
  const blocks = ruleBlocks(style, '.inspector').filter((b) => b.includes('background'));
  assert.ok(blocks.length, 'expected a top-level .inspector rule in src/style.css');
  for (const block of blocks) assert.match(block, /background:\s*var\(--panel\)/);
});

test('.inspector .panel-rail background matches .inspector background', () => {
  const inspector = ruleBlocks(style, '.inspector').filter((b) => b.includes('background'));
  const rails = ruleBlocks(network, '.inspector .panel-rail');
  assert.ok(rails.length, 'expected .inspector .panel-rail rule in src/network.css');
  const railBg = rails[0].match(/background:\s*([^;]+);/)?.[1]?.trim();
  const inspBg = inspector[0]?.match(/background:\s*([^;]+);/)?.[1]?.trim();
  assert.equal(railBg, 'var(--panel)');
  assert.equal(railBg, inspBg);
});

test('no stylesheet overrides the three properties elsewhere', () => {
  // mobile.css must not re-override the backgrounds or remove the border.
  assert.doesNotMatch(mobile, /\.tree-head[^{]*\{[^}]*border-bottom/);
  for (const css of [style, network, mobile]) {
    // Any exact .inspector / .inspector .panel-rail rule (also nested as
    // .net-workspace > .inspector) must keep background var(--panel).
    for (const sel of ['.inspector', '.inspector .panel-rail']) {
      for (const block of ruleBlocks(css, sel)) {
        const bg = block.match(/background:\s*([^;}]+)/)?.[1]?.trim();
        if (bg) assert.equal(bg, 'var(--panel)', sel);
      }
    }
    // .tree-head never overrides the border with a different value.
    for (const block of ruleBlocks(css, '.tree-head')) {
      const border = block.match(/border-bottom:\s*([^;}]+)/)?.[1]?.trim();
      if (border) assert.equal(border, '1px solid var(--line)');
    }
  }
});

test('subheader colors are unchanged: tabs --surface, chat header --surface-2', () => {
  const tabs = ruleBlocks(style, '.inspector-tabs').filter((b) => b.includes('background'));
  const header = ruleBlocks(style, '.chat-header').filter((b) => b.includes('background'));
  assert.ok(tabs.length, 'expected .inspector-tabs rule');
  assert.ok(header.length, 'expected .chat-header rule');
  assert.match(tabs[0], /background:\s*var\(--surface\)/);
  assert.match(header[0], /background:\s*var\(--surface-2\)/);
});
