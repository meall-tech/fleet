import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const component = (name: string) => readFileSync(new URL(`../apps/fleet-web-fe/src/components/${name}.vue`, import.meta.url), 'utf8');
test('archive toggle is icon-only, accessible and adjacent to management', () => {
 const source = component('NetworkSidebar');
 const button = source.slice(source.indexOf('<FleetButton', source.indexOf('<header class="tree-head">')), source.indexOf('aria-label="Manage devices"'));
 assert.match(button, /:aria-pressed="showArchived"/);
 assert.match(button, /:aria-label="showArchived \?/);
 assert.match(button, /:title="showArchived \?/);
 assert.match(button, /ArchiveRestore/);
 assert.doesNotMatch(button, />Active<|>Archived</);
 assert.match(source, /Archive \(\{\{ network.devices.value.reduce/);
 assert.match(source, /sessions\)/);
 assert.match(source, /v-else[\s\S]*NETWORK/);
});
test('archive suppresses activity but surfaces archived run rows with a restore action', () => {
 const sidebar = component('NetworkSidebar');
 // Archived runs are still read through the shared coordinator (filter switches per view),
 // and they render in the archive view instead of being blanked out.
 assert.match(sidebar, /archived: \(\) => showArchived.value/, 'the coordinator switches the run filter with the archive view');
 assert.match(sidebar, /showArchived.value \? archivedRunRows.value : ownerRuns.value/);
 assert.match(sidebar, /runOwners.value\[row.key\]/, 'archive-view run rows resolve their owner agent for restore');
 const jobs = component('SidebarJobs');
 assert.match(jobs, /emit\('restore'\)/, 'archived runs expose a restore action in the archive view');
 assert.match(jobs, /v-if="!archived && running\(item\)"/, 'archived runs offer no Stop action');
 const row = component('TreeRow');
 assert.match(row, /if \(showArchived.value\) return false/);
 assert.match(row, /!showArchived.value && \(session.value\?\.busy/);
 assert.match(row, /v-if="!showArchived && background"/);
 assert.match(row, /!showArchived && node.type === 'agent' && !busy/);
});
