// #80 regression tests: round-8 mobile/polish items. Non-browser: the panel
// functions are executed with injected reactive cells (no DOM, no browser), the
// rest are source-level assertions, per the job's browser-free policy.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

const fePath = new URL('../apps/fleet-web-fe/src/', import.meta.url);
const source = (name: string) => readFileSync(new URL(name, fePath), 'utf8');

// Execute real store functions with injected reactive cells, like issue73Flows.
function storeFunctions(names: string[], context: Record<string, unknown>) {
  const script = source('client/store.ts');
  const ast = ts.createSourceFile('store.ts', script, ts.ScriptTarget.Latest, true);
  const code = ast.statements
    .filter(n => ts.isFunctionDeclaration(n) && names.includes(n.name?.text ?? ''))
    .map(n => n.getText(ast).replace(/^export /, ''))
    .join('\n');
  const scope = vm.createContext(context);
  vm.runInContext(ts.transpileModule(code, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText, scope);
  return scope;
}
const cell = (value: any) => ({ value });

test('#80.1: settings modal tiles wrap titles and long strings inside the tile', () => {
  const sidebar = source('components/HubOperations.vue');
  assert.match(sidebar, /\.management-action-grid \.management-tile \{[^}]*white-space:normal;/,
    'FleetButton nowrap is overridden for the action-grid tiles');
  assert.match(sidebar, /\.management-tile strong \{[^}]*min-width:0;/);
  assert.match(sidebar, /\.management-tile strong \{[^}]*overflow-wrap:anywhere;/);
  assert.match(sidebar, /\.management-tile \.management-tile-desc \{[^}]*min-width:0;[^}]*overflow-wrap:anywhere;/,
    'descriptions keep their own wrapping contract');
});

test('#80.2: mobile model selector matches the compact 24px composer row', () => {
  const mobile = source('mobile.css');
  assert.match(mobile, /\.mini-usage \.queue-mode select \{ width: max-content; max-width: none; \}/);
  // Same compact sizing contract as the Follow-up select and the send/abort buttons.
  assert.match(mobile, /\.send-actions \.queue-mode select, \.mini-usage \.queue-mode select \{ min-height: 24px; height: 24px; font-size: 11px;/);
  assert.match(mobile, /\.mini-usage \.queue-mode > svg \{ width: 12px; height: 12px; right: 3px; \}/);
  assert.match(mobile, /\.mini-usage \.model-select img \{ width: 12px; height: 12px; \}/);
});

test('#80.3: Follow-up select sizes to its widest option, not a per-mode ch estimate', () => {
  const composer = source('components/Composer.vue');
  assert.doesNotMatch(composer, /--mode-width/, 'the fixed per-mode width estimate is gone');
  assert.doesNotMatch(composer, /'steer' \? 5/, 'the per-mode ch table is gone');
  const desktop = source('style.css');
  assert.match(desktop, /\.send-actions \.queue-mode select \{ width:max-content; min-width:14ch; max-width:none; \}/);
  const mobile = source('mobile.css');
  assert.match(mobile, /#80: the Follow-up select sizes to its content[\s\S]*width: max-content; min-width: 12ch; max-width: none;/);
  // The model select keeps its dynamic content width; only the mode select changed.
  assert.match(desktop, /\.composer-toolbar select \{ width:calc\(var\(--mode-width, 14ch\) \+ 48px\); max-width:28ch; \}/);
  assert.match(source('components/ModelDropdown.vue'), /--mode-width/);
});

test('#80.4: every fork control is a bare icon with no visible label or box', () => {
  const item = source('components/TranscriptItem.vue');
  const forks = item.match(/<button type="button"[^>]*class="fork-button"[\s\S]*?<\/button>/g) ?? [];
  assert.equal(forks.length, 4, 'all four fork call sites keep their controls');
  for (const fork of forks) {
    assert.doesNotMatch(fork, />\s*Fork\s*</, 'no visible "Fork" text');
    assert.match(fork, /GitFork/, 'icon-only control');
    assert.match(fork, /aria-label="`?Fork at entry/, 'accessible name preserved');
    assert.doesNotMatch(fork, /FleetButton/, 'no boxed button primitive');
  }
  assert.match(item, /title="Fork from this entry\. App State stays shared\."/);
  assert.match(item, /title="Fork after this result"/);
  // Hover/opacity behavior stays class-based; the classless button reset supplies no box.
  const style = source('style.css');
  assert.match(style, /\.entry:hover \.fork-button,\n\.fork-button:focus-visible \{\n  opacity: 1;\n\}/);
  assert.doesNotMatch(style, /\.fork-button \{[^}]*white-space: nowrap;/);
  assert.doesNotMatch(source('mobile.css'), /\.fork-button \{[^}]*font-size:/);
});

test('#80.5: the composer footnote is desktop-removed and mobile-retained', () => {
  const style = source('style.css');
  assert.match(style, /#80 item 5[\s\S]*@media \(min-width: 761px\) \{\n  \.composer-footnote \{ display: none; \}\n\}/);
  const mobile = source('mobile.css');
  assert.match(mobile, /\.composer-footnote \{margin-top:5\.5px/, 'mobile keeps its reassurance footnote');
  const composer = source('components/Composer.vue');
  assert.match(composer, /composer-footnote/, 'the mobile markup is retained');
});

test('#80.6 (operator-corrected): tab bar keeps its bottom border, tabs are flat with no vertical edges', () => {
  const style = source('style.css');
  const block = style.match(/\.inspector-tabs \{\n[^}]*\}/) ?? [''];
  assert.equal(block[0].includes('border-top'), false, 'no top container border');
  assert.match(block[0], /border-bottom:\s*1px solid var\(--line\)/, 'bottom horizontal border kept (operator-corrected)');
  const tabRule = style.match(/\.inspector-tabs button \{[^}]*\}/) ?? [''];
  assert.match(tabRule[0], /border-left:\s*0/, 'tab elements have no grey side borders from the secondary FleetButton variant');
  assert.match(tabRule[0], /border-right:\s*0/, 'tab elements have no grey side borders from the secondary FleetButton variant');
  assert.match(style, /\.inspector-tabs button\.active \{[\s\S]*?border-bottom-color: var\(--accent\);/,
    'the active accent underline remains');
  assert.doesNotMatch(style, /\.net-workspace > \.inspector \{[^}]*border-left:\s*1px/, 'no side border on the sidebar tabs panel');
});

test('#80.7: mobile jump-to-latest has a >=40px touch target; desktop unchanged', () => {
  const mobile = source('mobile.css');
  const block = mobile.match(/#80 item 7[\s\S]*?@media \(max-width: 760px\) \{\n  \.jump-latest \{ min-height: 40px;/)?.[0] ?? '';
  assert.ok(block);
  const desktop = source('style.css');
  const pill = desktop.match(/\.jump-latest \{[\s\S]*?\n\}/)?.[0] ?? '';
  assert.match(pill, /padding: 7px 14px;/, 'desktop keeps the thin pill');
});

test('#80.8: selecting an entry closes both sidebars on mobile', () => {
  const store = source('client/store.ts');
  assert.match(store, /#80 item 8[\s\S]*if \(narrow\.value\) ui\.inspectorOverlay = false;/,
    'select() closes the inspector overlay when narrow');
  // Executed: the real select() with narrow on and both panels open.
  const fn = storeFunctions(['select'], {
    ui: { drawer: true, inspectorOverlay: true },
    narrow: cell(true),
    overviewDeviceId: cell(undefined),
    selected: cell(undefined),
    dockLayoutActive: cell(false),
    openDockPanel: () => {},
    chatPanelId: () => '',
    toggle: () => {}, reveal: () => {}, pendingReveal: null,
  });
  fn.select({ deviceId: 'd', sessionId: 's', agentId: 'a' });
  assert.equal(fn.ui.drawer, false);
  assert.equal(fn.ui.inspectorOverlay, false, 'conversation is visible with both sidebars closed');
});

test('#80.9: at most one mobile sidebar; desktop behavior unchanged', () => {
  const store = source('client/store.ts');
  const fns = storeFunctions(['showInspector', 'hideInspector', 'toggleTree'], {
    ui: { drawer: false, inspectorOverlay: false, tab: 'session' },
    narrow: cell(true),
    layout: { tree: false, inspector: false },
    // Dock mode is inactive in this fixture; the dock panel openers are stubs.
    dockLayoutActive: cell(false),
    openDockPanel: () => {},
    toggleDockPanel: () => {},
  });
  // Opening the inspector overlay closes the network drawer.
  fns.ui.drawer = true;
  fns.showInspector();
  assert.equal(fns.ui.inspectorOverlay, true);
  assert.equal(fns.ui.drawer, false, 'drawer closed by showInspector');
  // Opening the drawer closes the inspector overlay.
  fns.ui.inspectorOverlay = true;
  fns.toggleTree();
  assert.equal(fns.ui.drawer, true);
  assert.equal(fns.ui.inspectorOverlay, false, 'overlay closed by toggleTree');
  assert.equal(fns.layout.tree, true);
  // Closing the drawer leaves the overlay closed.
  fns.toggleTree();
  assert.equal(fns.ui.drawer, false);
  assert.equal(fns.ui.inspectorOverlay, false);
  // Desktop: drawer toggles independently of the inspector column.
  const desktop = storeFunctions(['showInspector', 'toggleTree'], {
    ui: { drawer: false, inspectorOverlay: false, tab: 'session' },
    narrow: cell(false),
    layout: { tree: false, inspector: false },
    dockLayoutActive: cell(false),
    openDockPanel: () => {},
    toggleDockPanel: () => {},
  });
  desktop.ui.drawer = true;
  desktop.showInspector();
  assert.equal(desktop.layout.inspector, true);
  assert.equal(desktop.ui.inspectorOverlay, false, 'desktop uses the column, not the overlay');
  desktop.toggleTree();
  assert.equal(desktop.layout.tree, true, 'desktop toggles the tree column');
  assert.equal(desktop.ui.drawer, true, 'desktop never touches the mobile drawer state');
  assert.match(source('App.vue'), /@click="toggleTree\(\)"/, 'header routes through the store');
  assert.doesNotMatch(source('App.vue'), /@click="ui\.drawer = !ui\.drawer"/);
});

test('desktop dock mode collapses the permanent Network sidebar instead of ignoring its toggle', () => {
  const desktop = storeFunctions(['toggleTree'], {
    dockLayoutActive: cell(true), narrow: cell(false), layout: { tree: true },
    ui: { drawer: false, inspectorOverlay: false },
  });
  desktop.toggleTree();
  assert.equal(desktop.layout.tree, false);
  assert.equal(desktop.ui.drawer, false);
  desktop.toggleTree();
  assert.equal(desktop.layout.tree, true);
});
