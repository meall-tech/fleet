// #152: network sidebar active-only filter — devices/sessions always stay
// visible (only agent rows filter) and the filter-specific empty state never
// shows the "No devices yet" bootstrap hint. Unit-level, node:test, no browsers.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { activeOnlyTree, sidebarRows, runKey } from "../apps/fleet-web-fe/src/client/sidebar-rows.js";
import { networkTreeState } from "../apps/fleet-web-fe/src/client/tree-states.js";
import { replyKey } from "../apps/fleet-web-fe/src/client/unread-replies.js";
import type { TreeNode } from "../../fleet-sdk/src/models.js";
import type { AgentSummary } from "../../fleet-sdk/src/api.js";

const FE = new URL("../apps/fleet-web-fe/", import.meta.url);
const read = (f: string) => readFileSync(new URL(f, FE), "utf8");

/** Flatten every node key, mirroring what the sidebar actually renders. */
const keys = (nodes: TreeNode[]): string[] => nodes.flatMap(n => [n.key, ...keys(n.children)]);
const agent = (id: number, busy = false, children: TreeNode[] = [], deviceId = "d", sessionId = "s"): TreeNode => ({
 type: "agent",
 key: `${deviceId}/${sessionId}/a/${id}`,
 deviceId,
 sessionId,
 agent: { id, name: `a${id}`, named: false, kind: "root", busy, background: 0 } as AgentSummary,
 stale: false,
 children,
});
const session = (children: TreeNode[], key = "d/s"): TreeNode => ({ type: "session", key, deviceId: "d", session: { id: "s", name: "s" } as never, stale: false, children });
const device = (children: TreeNode[], key = "d"): TreeNode => ({ type: "device", key, device: { id: "d" } as never, status: "online", stale: false, children });

// Criterion 1: when every agent matches (busy or unread), the filtered tree keeps the
// full structure — the sidebar renders it exactly like the raw tree (and skips the
// filter entirely when the toggle is off; off->on->off is covered in issue148's test).
test("filter with everything matching keeps the full tree structure", () => {
 const tree = [device([session([agent(1, true), agent(2, true)])])];
 assert.deepEqual(activeOnlyTree(tree, new Set()), tree);
 const unread = new Set([replyKey("d", "s", 1), replyKey("d", "s", 2)]);
 assert.deepEqual(activeOnlyTree([device([session([agent(1), agent(2)])])], unread),
  [device([session([agent(1), agent(2)])])]);
});

// Criterion 2: filter on, all idle, no unread — devices/sessions remain; empty agent lists.
test("filter on with zero matching agents keeps devices and sessions with empty agent lists", () => {
 const tree = [device([session([agent(1, false), agent(2, false)])])];
 const filtered = activeOnlyTree(tree, new Set());
 assert.deepEqual(keys(filtered), ["d", "d/s"]);
 assert.deepEqual(filtered[0].children[0].children, [], "agent list emptied, node survives");
});

// Criterion 3: matching agents shown, idle siblings hidden.
test("filter on shows busy/unread agents and hides idle siblings, per session", () => {
 const tree = [
  device([
   session([agent(1, false, [], "d", "s1"), agent(2, true, [], "d", "s1")], "d/s1"),
   session([agent(3, false, [], "d", "s2")], "d/s2"),
  ], "d1"),
 ];
 const unread = new Set([replyKey("d", "s2", 3)]);
 const filtered = activeOnlyTree(tree, unread);
 assert.deepEqual(keys(filtered), ["d1", "d/s1", "d/s1/a/2", "d/s2", "d/s2/a/3"]);
});

// Criterion 4: needsInput agents still do not count (criteria unchanged from #149).
test("needsInput-only sessions render with an empty agent list, not the agent", () => {
 const filtered = activeOnlyTree([device([session([agent(9)])])], new Set());
 assert.deepEqual(keys(filtered), ["d", "d/s"]);
});

// Criterion 5: run rows under surviving parents still render through the pipeline.
test("durable-job run rows attached to a surviving device/session still render", () => {
 const tree = [device([session([agent(1, false)])], "d")];
 const filtered = activeOnlyTree(tree, new Set());
 const expanded = new Set(["d", "d/s"]);
 const runs = { "d": [{ id: 7, def: "job", startedAt: 100 } as never] };
 const rows = sidebarRows(filtered, expanded, runs);
 assert.deepEqual(rows.map(r => r.key), ["d", "d/s", runKey("d", 7)], "run row survives the filter");
});

// Criterion 6: the state function separates a genuinely empty network from a filter that matched nothing.
test("networkTreeState: activeOnlyEmpty yields the filter-specific state, not the bootstrap 'empty'", () => {
 assert.equal(networkTreeState({ rowCount: 0, networkReady: true }), "empty", "genuinely empty network keeps #121 behavior");
 assert.equal(networkTreeState({ rowCount: 0, networkReady: false }), "loading", "#121 loading state untouched");
 assert.equal(networkTreeState({ rowCount: 0, networkReady: true, activeOnlyEmpty: true }), "activeOnlyEmpty");
 assert.equal(networkTreeState({ rowCount: 0, networkReady: false, activeOnlyEmpty: true }), "activeOnlyEmpty", "filter state wins over the wait");
 assert.equal(networkTreeState({ rowCount: 3, networkReady: true, activeOnlyEmpty: true }), "ready", "rows win");
 assert.equal(networkTreeState({ rowCount: 0, networkReady: true, activeOnlyEmpty: false }), "empty", "filter off: unchanged");
});

test("NetworkSidebar wires the discriminator and the filter-specific copy (source review, non-browser)", () => {
 const sidebar = read("src/components/NetworkSidebar.vue");
 assert.match(sidebar, /activeOnlyEmpty = computed\(/, "the discriminator is a computed on store state");
 assert.match(sidebar, /showActiveOnly\.value &&\s*\n\s*!showArchived\.value &&\s*\n\s*displayTree\.value\.length > 0/, "filter on, archive ignored, underlying tree non-empty");
 assert.match(sidebar, /activeOnlyEmpty: activeOnlyEmpty/, "the discriminator is threaded into the state helper");
 assert.match(sidebar, /=== 'activeOnlyEmpty'/, "a dedicated branch exists");
 assert.match(sidebar, /No active or unread agents\./, "the filter-specific copy renders");
 assert.ok(sidebar.indexOf("=== 'empty'") < sidebar.indexOf("No devices yet"), "the bootstrap hint stays the 'empty' branch");
 assert.ok(sidebar.indexOf("No devices yet") < sidebar.indexOf("=== 'activeOnlyEmpty'"), "the filter branch is separate, after the bootstrap branch");
 const states = read("src/client/tree-states.ts");
 assert.doesNotMatch(states, /fleet-network\.yaml/, "the state layer stays presentation-only");
});
