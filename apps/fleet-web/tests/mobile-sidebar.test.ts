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
  assert.ok(app.includes('@click="ui.drawer = !ui.drawer"'));
  assert.ok(app.includes('@click="ui.inspectorOverlay ? hideInspector() : showInspector()"'));
  assert.match(app, /<PanelLeft class="desktop-panel-icon"/);
  assert.match(app, /<PanelRight class="desktop-panel-icon"/);
});
test('collapse suppression belongs only to inclusive 760px mobile breakpoint', () => {
  const css = source('network.css');
  assert.match(css, /@media \(max-width: 760px\) \{\s*\/\*[^*]*\*\/\s*\.network-sidebar \.panel-toggle,\s*\.inspector \.panel-toggle \{\s*display: none;/);
  for (const component of ['NetworkSidebar', 'Inspector']) assert.match(source(`components/${component}.vue`), /panel-toggle/);
});
