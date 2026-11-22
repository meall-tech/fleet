import assert from "node:assert/strict";
import { test } from "node:test";
import { AgentModel } from "../../fleet-sdk/src/models.js";
import type { WireAssistantMessage, WireSnapshotEvent } from "../../fleet-sdk/src/api.js";
import { agentEvents } from "../src/agent-events.js";

const usage = { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } };

test("streamed text uses deltas without losing history outside the watch window", () => {
  const message: WireAssistantMessage = { role: "assistant", provider: "faux", model: "faux", usage, stopReason: "stop", content: [{ type: "text", text: "x".repeat(100_000) }] };
  const before: WireSnapshotEvent = {
    type: "snapshot", entries: Array.from({ length: 80 }, (_, i) => ({ id: i + 1, conversationId: 1, kind: "pi.user", model: [{ role: "user", content: `message ${i}` }] })),
    run: { inputs: [80] }, generation: { attempt: 1, message }, tools: [], nestedTools: [], compactions: [], inbox: [], agent: {}, usage: { models: {}, tools: {} },
  };
  const after: WireSnapshotEvent = { ...before, entries: before.entries.slice(-50), generation: { ...before.generation!, message: { ...message, content: [{ type: "text", text: "x".repeat(100_000) + " done" }] } } };
  const model = new AgentModel();
  model.apply({ type: "snapshot", snapshot: before, inbox: [] });
  const events = agentEvents(before, after, [["a", ["docs", "pi.live", "generation", "message", "content", 0, "text"], " done"]], 80);
  assert.ok(JSON.stringify(events).length < 1000, "a token update must not retransmit the growing response or transcript");
  model.apply({ type: "batch", events });
  assert.equal(model.state.items.filter(item => item.kind === "user").length, 80);
  const live = model.state.items.at(-1)!;
  assert.equal(live.kind, "assistant");
  assert.deepEqual(live.kind === "assistant" && live.blocks[0], { type: "text", text: "x".repeat(100_000) + " done" });
});

test("replacement operations replace streamed content instead of appending stale prefixes", () => {
  const message: WireAssistantMessage = { role: "assistant", provider: "faux", model: "faux", usage, stopReason: "stop", content: [{ type: "text", text: "abandoned response" }] };
  const before: WireSnapshotEvent = { type: "snapshot", entries: [], generation: { attempt: 1, message }, tools: [], compactions: [], inbox: [], agent: {}, usage: { models: {}, tools: {} } };
  const replacement = { ...message, content: [{ type: "text" as const, text: "replacement response" }] };
  const after = { ...before, generation: { attempt: 1, message: replacement } };
  const model = new AgentModel();
  model.apply({ type: "snapshot", snapshot: before, inbox: [] });
  model.apply({ type: "batch", events: agentEvents(before, after, [["s", ["docs", "pi.live", "generation", "message"], { ...replacement, usage: { ...usage } }]], 0) });
  const live = model.state.items.at(-1)!;
  assert.deepEqual(live.kind === "assistant" && live.blocks[0], { type: "text", text: "replacement response" });
});

test("tool argument appends address the block, not the whole message", () => {
  const message: WireAssistantMessage = { role: "assistant", provider: "faux", model: "faux", usage, stopReason: "toolUse", content: [{ type: "toolCall", id: "call-1", name: "bash", arguments: { command: "echo" } }] };
  const before: WireSnapshotEvent = { type: "snapshot", entries: [], generation: { attempt: 1, message }, tools: [], compactions: [], inbox: [], agent: {}, usage: { models: {}, tools: {} } };
  const after: WireSnapshotEvent = { ...before, generation: { attempt: 1, message: { ...message, content: [{ type: "toolCall", id: "call-1", name: "bash", arguments: { command: "echo hello" } }] } } };
  const model = new AgentModel();
  model.apply({ type: "snapshot", snapshot: before, inbox: [] });
  model.apply({ type: "batch", events: agentEvents(before, after, [["a", ["docs", "pi.live", "generation", "message", "content", 0, "arguments", "command"], " hello"]], 0) });
  const live = model.state.items.at(-1)!;
  assert.equal(live.kind, "assistant");
  const block = live.kind === "assistant" ? live.blocks[0] : undefined;
  assert.deepEqual(block?.type === "tool" && block.call.args, { command: "echo hello" });
});
