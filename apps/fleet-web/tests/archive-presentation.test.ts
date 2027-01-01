import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const component = (name: string) => readFileSync(new URL(`../apps/fleet-web-fe/src/components/${name}.vue`, import.meta.url), 'utf8');
test('network header separates identity from labeled view controls', () => {
 const source = component('NetworkSidebar');
 const header = source.slice(source.indexOf('<header class="tree-head">'), source.indexOf('</header>'));
 assert.match(header, /class="network-heading"/);
 assert.match(header, /NETWORK/);
 assert.match(header, /class="network-device-count"/);
 assert.match(header, /network-header-actions network-view-switcher/);
 assert.match(header, /role="radiogroup" aria-label="Network views"/);
 assert.match(header, /role="radio"/);
 assert.match(header, /:aria-checked="networkView === view.id"/);
 assert.match(header, /@click="chooseNetworkView\(view.id\)"/);
 assert.match(header, /aria-label="Collapse network"/);
 assert.doesNotMatch(header, /Hub ops|manage-trigger|HubOperations/);
 for (const name of ["Everything", "Active", "Archive"]) assert.ok(source.includes(`title: "${name}"`));
 assert.match(source, /showActiveOnly.value = view === "active"/);
 assert.match(source, /showArchived.value = view === "archive"/);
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

test('Hub operations belongs to the app header before settings, independent of sidebar mounting', () => {
 const app = readFileSync(new URL('../apps/fleet-web-fe/src/App.vue', import.meta.url), 'utf8');
 const header = app.slice(app.indexOf('<div class="top-actions">'), app.indexOf('<!-- issue-121 operator follow-up: floating overlay.'));
 assert.match(header, /<HubOperations \/>/);
 assert.ok(header.indexOf('<HubOperations />') < header.indexOf('title="About and settings"'));
 const hub = component('HubOperations');
 assert.match(hub, /aria-label="Hub operations"/);
 assert.match(hub, /<Waypoints/);
 assert.match(hub, /managementDialog.value\?\.showModal\(\)/);
 assert.match(hub, /manageTrigger.value\?\.focus\(\)/);
 assert.doesNotMatch(component('NetworkSidebar'), /managementDialog|manageOpen/);
});
