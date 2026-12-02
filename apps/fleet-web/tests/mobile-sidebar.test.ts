import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const source = (name: string) => readFileSync(new URL('../apps/fleet-web-fe/src/' + name, import.meta.url), 'utf8');
test('mobile header icons follow drawer state with accessible disclosure and original handlers', () => {
  const app = source('App.vue');
  for (const [label, state, icon] of [['network', 'drawer', 'Menu'], ['inspector', 'inspectorOverlay', 'Wrench']]) {
    assert.ok(app.includes(`aria-label="Toggle ${label}"`));
    assert.ok(app.includes(`:aria-expanded="ui.${state}"`));
    assert.ok(app.includes(`<X v-if="ui.${state}" class="mobile-panel-icon" :size="19" /><${icon} v-else class="mobile-panel-icon" :size="19" />`));
  }
  assert.ok(app.includes('@click="toggleTree()"'), 'drawer header button routes through the store for single-sidebar exclusion');
  assert.ok(app.includes('@click="ui.inspectorOverlay ? hideInspector() : showInspector()"'));
  assert.match(app, /<PanelLeft class="desktop-panel-icon"/);
  assert.match(app, /<PanelRight class="desktop-panel-icon"/);
});
test('collapse suppression belongs only to inclusive 760px mobile breakpoint', () => {
  const css = source('network.css');
  assert.match(css, /@media \(max-width: 760px\) \{\s*\/\*[^*]*\*\/\s*\.network-sidebar \.panel-toggle,\s*\.inspector \.panel-toggle \{\s*display: none;/);
  for (const component of ['NetworkSidebar', 'Inspector']) assert.match(source(`components/${component}.vue`), /panel-toggle/);
});

test('job rows share the ordinary tree-row density contract on phone and desktop', () => {
  const jobs = source('components/SidebarJobs.vue');
  const css = source('network.css');
  // No parallel layout: the run row element reuses .tree-row, so every tree-row sizing,
  // typography, indentation and action rule (including any phone overrides) applies to it too.
  assert.match(jobs, /class="tree-row job"/);
  assert.doesNotMatch(jobs, /min-height:\s*34px/, 'row height comes from the shared contract, not a copy');
  assert.doesNotMatch(jobs, /font-size:\s*15px/, 'label size comes from the shared contract, not a copy');
  assert.doesNotMatch(jobs, /paddingLeft/, 'indentation uses the shared --depth variable');
  assert.match(jobs, /'--depth': depth/);
  // The shared contract keeps one 760px breakpoint and one 34px row height for both node kinds.
  const treeRowBlocks = css.match(/\.tree-row \{[^}]*\}/g) ?? [];
  assert.ok(treeRowBlocks.some((block) => /min-height:\s*34px/.test(block) && /font-size:\s*15px/.test(block)));
  assert.ok(!/\.sidebar-job \{/.test(css), 'the oversized parallel job layout is gone');
  assert.match(jobs, /offline: !online/, 'unreachable cores use the same inactive presentation as agent rows');
});
