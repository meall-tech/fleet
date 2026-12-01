import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const component = (name: string) => readFileSync(new URL(`../apps/fleet-web-fe/src/components/${name}.vue`, import.meta.url), 'utf8');
test('archive toggle is icon-only, accessible and adjacent to management', () => {
 const source = component('NetworkSidebar');
 const button = source.slice(source.indexOf('<button', source.indexOf('<header class="tree-head">')), source.indexOf('aria-label="Manage devices"'));
 assert.match(button, /:aria-pressed="showArchived"/);
 assert.match(button, /:aria-label="showArchived \?/);
 assert.match(button, /:title="showArchived \?/);
 assert.match(button, /ArchiveRestore/);
 assert.doesNotMatch(button, />Active<|>Archived</);
 assert.match(source, /Archive \(\{\{ network.devices.value.reduce/);
 assert.match(source, /sessions\)/);
 assert.match(source, /v-else[\s\S]*NETWORK/);
});
test('archive suppresses job polling, job rows and activity without changing live data', () => {
 const sidebar = component('NetworkSidebar');
 assert.match(sidebar, /if \(showArchived.value\) return \[\]/);
 assert.match(sidebar, /showArchived.value \? \{\} : ownerRuns.value/);
 const row = component('TreeRow');
 assert.match(row, /if \(showArchived.value\) return false/);
 assert.match(row, /!showArchived.value && \(session.value\?\.busy/);
 assert.match(row, /v-if="!showArchived && background"/);
 assert.match(row, /!showArchived && node.type === 'agent' && !busy/);
});
