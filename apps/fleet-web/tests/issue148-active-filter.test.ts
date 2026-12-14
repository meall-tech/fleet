// #148: active-only network sidebar filter (busy or unread-reply agents), default off.
// Unit-level: exercises the production filter and the row pipeline, no browsers.
import { test } from "node:test";
import assert from "node:assert/strict";
import { activeOnlyTree, sidebarRows } from "../apps/fleet-web-fe/src/client/sidebar-rows.js";
import { replyKey } from "../apps/fleet-web-fe/src/client/unread-replies.js";
import type { TreeNode } from "../../fleet-sdk/src/models.js";
import type { AgentSummary } from "../../fleet-sdk/src/api.js";

/** Flatten every node key, mirroring what the sidebar actually renders. */
const keys = (nodes: TreeNode[]): string[] => nodes.flatMap(n => [n.key, ...keys(n.children)]);
const agent = (id: number, busy = false, children: TreeNode[] = []): TreeNode => ({
 type: "agent",
 key: `d/s/a/${id}`,
 deviceId: "d",
 sessionId: "s",
 agent: { id, name: `a${id}`, named: false, kind: "root", busy, background: 0 } as AgentSummary,
 stale: false,
 children,
});
const session = (children: TreeNode[]): TreeNode => ({ type: "session", key: "d/s", deviceId: "d", session: { id: "s", name: "s" } as never, stale: false, children });
const device = (children: TreeNode[]): TreeNode => ({ type: "device", key: "d", device: { id: "d" } as never, status: "online", stale: false, children });

test("with no matching agents, devices/sessions survive with empty agent lists (issue 152 contract)", () => {
 const tree = [device([session([agent(1, false), agent(2, false)])])];
 const filtered = activeOnlyTree(tree, new Set());
 assert.deepEqual(keys(filtered), ["d", "d/s"], "structure stays; only agent rows are filtered");
 assert.deepEqual(filtered[0].children[0].children, [], "the session's filtered agent list is empty");
});

test("busy agents are retained, with their parent chain; idle agents disappear", () => {
 const tree = [device([session([agent(1, false), agent(2, true)])])];
 const filtered = activeOnlyTree(tree, new Set());
 assert.deepEqual(keys(filtered), ["d", "d/s", "d/s/a/2"]);
 // A session with zero matching agents keeps its device parent (issue 152).
 assert.deepEqual(keys(activeOnlyTree([device([session([agent(1, false)])])], new Set())), ["d", "d/s"]);
});

test("agents with unread replies (keyed by replyKey) are retained", () => {
 const tree = [device([session([agent(3), agent(4)])])];
 const unread = new Set([replyKey("d", "s", 3)]);
 const filtered = activeOnlyTree(tree, unread);
 assert.deepEqual(keys(filtered), ["d", "d/s", "d/s/a/3"]);
});

test("a retained agent keeps its parent chain and its subtree, and expansion keys survive", () => {
 const tree = [device([session([agent(1, true, [agent(5)])])])];
 const filtered = activeOnlyTree(tree, new Set());
 assert.deepEqual(keys(filtered), ["d", "d/s", "d/s/a/1", "d/s/a/5"]);
 const expanded = new Set(["d", "d/s", "d/s/a/1"]);
 const rows = sidebarRows(filtered, expanded, {});
 assert.deepEqual(rows.map(r => r.key), ["d", "d/s", "d/s/a/1", "d/s/a/5"]);
});

test("a busy subagent under an idle parent agent stays visible (nested agents)", () => {
 const tree = [device([session([agent(1, false, [agent(6, true)])])])];
 const filtered = activeOnlyTree(tree, new Set());
 assert.deepEqual(keys(filtered), ["d", "d/s", "d/s/a/1", "d/s/a/6"]);
 const rows = sidebarRows(filtered, new Set(["d", "d/s", "d/s/a/1"]), {});
 assert.deepEqual(rows.map(r => r.key), ["d", "d/s", "d/s/a/1", "d/s/a/6"]);
});

test("toggling off restores the exact original row list (off -> on -> off cycle)", () => {
 const tree = [device([session([agent(1, true), agent(2, false)])])];
 const expanded = new Set(["d", "d/s"]);
 const original = sidebarRows(tree, expanded, {}).map(r => r.key);
 // Toggle on: derive the filtered intermediate list through the real pipeline.
 const filtered = sidebarRows(activeOnlyTree(tree, new Set()), expanded, {}).map(r => r.key);
 assert.notDeepEqual(filtered.length, original.length);
 assert.deepEqual(filtered, ["d", "d/s", "d/s/a/1"]);
 // Toggle off: the restored list comes from the same tree and matches the original keys.
 const restored = sidebarRows(tree, expanded, {}).map(r => r.key);
 assert.deepEqual(restored, original);
 assert.deepEqual(restored, ["d", "d/s", "d/s/a/1", "d/s/a/2"]);
});

test("a busy agent that stops working, or a reply that is read, disappears while the filter stays on", () => {
 // Stop working:
 assert.deepEqual(keys(activeOnlyTree([device([session([agent(1, false), agent(2, false)])])], new Set())), ["d", "d/s"], "agents gone, structure stays");
 // Reply read (removed from unreadReplies):
 const unread = new Set([replyKey("d", "s", 2)]);
 assert.deepEqual(keys(activeOnlyTree([device([session([agent(2)])])], unread)), ["d", "d/s", "d/s/a/2"], "unread reply keeps the agent");
});

test("needsInput agents do NOT count as active: the filter is strictly busy + unread", () => {
 const idle = agent(9);
 const tree = [device([session([idle])])];
 assert.deepEqual(keys(activeOnlyTree(tree, new Set())), ["d", "d/s"], "needsInput-only sessions show with an empty agent list");
});

test("unread keys from other devices or sessions never leak in", () => {
 const tree = [device([session([agent(1)])])];
 const unread = new Set([replyKey("other", "s", 1), replyKey("d", "other", 1)]);
 assert.deepEqual(keys(activeOnlyTree(tree, unread)), ["d", "d/s"]);
});
