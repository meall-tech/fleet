// Issue #162: large sessions could never load in the Web UI — the initial agent snapshot was one oversized SSE frame
// that exceeded the hub's 4 MB writable cap and killed the whole browser stream on every reconnect, and a watch
// stopped while the slow snapshot was assembled escaped `agentStream` as an unhandled throw. Non-browser tests over
// the production paths: snapshot bounding + paging, bounded stream delivery over a real store, and the watch-start
// fault contract.
import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/chord/context";
import type { Frame, WireAgentState, WireEntry } from "../../fleet-sdk/src/api.js";
import type { ConversationWatch } from "@earendil-works/pi-durable";
import {
  SNAPSHOT_ENTRY_BUDGET,
  agentSnapshot,
  agentStream,
  boundSnapshotEntries,
  startAgentWatch,
} from "../src/streams.js";
import type { Conversation } from "@earendil-works/pi-durable";
import { faux, tempStore, until } from "./helpers.js";
import { Harness, createRegistry } from "@earendil-works/pi-durable";
import { createModels } from "@earendil-works/pi-ai/models";
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";
import { mkdtemp, mkdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const bigEntry = (payload: string, id = 0): WireEntry => ({
  id,
  conversationId: 1,
  kind: "test.big",
  data: { blob: payload },
});

test("#162: boundSnapshotEntries keeps the newest entries inside the budget and reports what was dropped", () => {
  // Four entries of ~1 KB each; a 2.5 KB budget keeps only the last two.
  const entries = [1, 2, 3, 4].map((n) => bigEntry("x".repeat(1000), n));
  const bounded = boundSnapshotEntries(entries, 2500);
  assert.deepEqual(bounded.entries.map((e) => e.id), [3, 4], "newest-first window");
  assert.equal(bounded.dropped, 2);
  assert.equal(bounded.oldestDropped, 1);
  const serialized = JSON.stringify(bounded.entries).length;
  assert.ok(serialized <= 2500 + 4, `window fits the budget: ${serialized}`);
});

test("#162: boundSnapshotEntries always keeps at least the newest entry, and nothing for empty input", () => {
  const huge = [bigEntry("y".repeat(1000), 7)];
  const bounded = boundSnapshotEntries(huge, 10);
  assert.deepEqual(bounded.entries, huge, "the transcript head is never lost, even oversized");
  assert.equal(bounded.dropped, 0);
  assert.equal(bounded.oldestDropped, undefined);
  assert.deepEqual(boundSnapshotEntries([], 100), { entries: [], dropped: 0 });
  // The default budget is far below the hub's outer 4 MB cap.
  assert.ok(SNAPSHOT_ENTRY_BUDGET < 1_000_000);
});

test("#162: boundSnapshotEntries never goes negative on the boundary", () => {
  const entries = [bigEntry("a".repeat(50), 1), bigEntry("b".repeat(50), 2), bigEntry("c".repeat(50), 3)];
  // Budgets are over the serialized wire size of each entry (id/kind wrapper included), not the raw payload.
  const size = (e: WireEntry) => JSON.stringify(e).length;
  assert.deepEqual(boundSnapshotEntries(entries, size(entries[1]) + size(entries[2])).entries.map((e) => e.id), [2, 3]);
  assert.deepEqual(boundSnapshotEntries(entries, size(entries[1]) + size(entries[2]) - 1).entries.map((e) => e.id), [3]);
  assert.deepEqual(boundSnapshotEntries(entries, size(entries[2]) - 1).entries.map((e) => e.id), [3], "one entry alone still stays");
});

test("#162: agentSnapshot bounds a conversation whose full history far exceeds the frame budget", async () => {
  const root = await mkdtemp(join(tmpdir(), "fleet-162-"));
  try {
    const harness = await Harness.open(await openNodeSqliteStorage(join(root, "agent.sqlite")), {
      models: createModels(), registry: createRegistry(),
    }, ctx);
    const conversation = await harness.root(ctx);
    // 120 entries x ~40 KB: the full snapshot would serialize to ~4.8 MB, past the hub cap.
    for (let i = 0; i < 120; i++)
      await harness.commit((tx) => tx.appendEntry(conversation.id, { kind: "test.big", data: `blob-${i}:${"x".repeat(40_000)}` }), ctx);
    const all = (await conversation.entries({}, 2000, undefined, ctx)).items;
    const total = all.length;
    const firstId = all.at(-1)!.id;
    const lastId = all[0]!.id;
    assert.ok(total >= 120, `fixture is over cap: ${total} entries`);

    const watch = await conversation.watch(ctx);
    const agent: WireAgentState = {
      model: { provider: "faux", modelId: "echo" } as unknown as WireAgentState["model"], thinkingLevel: "off", maxTurns: undefined as unknown as number,
      extensions: [], tools: [], instructions: undefined as unknown as string, cwd: root,
    };
    const snapshot = await agentSnapshot(conversation, watch.value, agent);
    const serialized = JSON.stringify(snapshot).length;
    assert.ok(serialized < SNAPSHOT_ENTRY_BUDGET + 2048, `snapshot frame bounded: ${serialized}`);
    assert.ok(snapshot.entries.length < total);
    assert.ok(snapshot.entries.length >= 2, "several recent entries still load at once");
    assert.equal(snapshot.entries.at(-1)!.id, lastId, "the newest entries are the kept ones");
    assert.deepEqual(snapshot.historyTruncated, { oldestDropped: firstId, dropped: total - snapshot.entries.length });

    // The dropped history stays retrievable via the existing cursor paging (newest-first pages).
    const seen: number[] = [];
    let cursor: string | undefined;
    let pages = 0;
    while (pages++ < 10) {
      const raw = await conversation.entries({}, 50, cursor === undefined ? undefined : JSON.parse(Buffer.from(cursor, "base64url").toString("utf8")), ctx);
      for (const entry of raw.items) seen.push(entry.id);
      if (raw.next === undefined) break;
      cursor = Buffer.from(JSON.stringify(raw.next)).toString("base64url");
    }
    assert.deepEqual(seen.sort((a, b) => a - b), all.map((e) => e.id).sort((a, b) => a - b), "full history assembles from pages");
    await watch.stop();
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------- agentStream over a real store

/** A minimal SSE response double: captures writes, tracks buffered bytes, supports a clean `end`. */
function stubRes() {
  const res = new EventEmitter() as EventEmitter & {
    writableLength: number;
    ended?: boolean;
    write: (chunk: string) => boolean;
    end: () => void;
    status: (n: number) => unknown;
    set: (h: unknown) => unknown;
    flushHeaders: () => void;
  };
  const chunks: string[] = [];
  Object.assign(res, {
    writableLength: 0,
    status: () => res,
    set: () => res,
    flushHeaders: () => {},
    write: (chunk: string) => {
      chunks.push(chunk);
      res.writableLength += chunk.length;
      return true;
    },
    end: () => {
      res.ended = true;
      res.emit("close");
    },
  });
  (res as unknown as { socket: unknown }).socket = { setNoDelay: () => {} };
  return { res, chunks, frames: () => framesOf(chunks) };
}

function framesOf(chunks: string[]): Frame[] {
  return chunks
    .join("")
    .split("\n")
    .filter((line) => line.startsWith("data: "))
    .map((line) => JSON.parse(line.slice(6)) as Frame);
}

const stubAgent = (cwd: string): WireAgentState => ({
  model: { provider: "faux", modelId: "echo" } as unknown as WireAgentState["model"], thinkingLevel: "off", maxTurns: undefined as unknown as number,
  extensions: [], tools: [], instructions: undefined as unknown as string, cwd,
});

/** A conversation proxy whose first `watch()` answers return queued handles instead of the real one. */
function withWatchQueue(c: Conversation, queue: Array<Partial<ConversationWatch>>): Conversation {
  return new Proxy(c, {
    get(target, prop, recv) {
      if (prop === "watch")
        return async () => {
          const next = queue.shift();
          if (next) return next as ConversationWatch;
          return (target.watch as unknown as (x: unknown) => Promise<ConversationWatch>)((ctx as unknown as { __brand?: string } & typeof ctx));
        };
      const value = Reflect.get(target, prop, recv);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
};

const neverEnded = (): Partial<ConversationWatch> => ({
  value: { docs: {}, entries: [] } as unknown as ConversationWatch["value"],
  start: () => { throw new Error("Watch is stopped"); },
  closed: new Promise<never>(() => {}),
  stop: async () => ({ kind: "stopped" as const }) as unknown as never,
});

test("#162: the agent stream opens with a bounded snapshot over an over-cap session and keeps delivering", async () => {
  const t = await tempStore();
  const store = await t.open();
  try {
    const row = await store.create({ name: "Large", cwd: t.work, model: faux });
    const resolved = await store.resolveAgent(row.id, "main");
    for (let i = 0; i < 60; i++)
      await resolved.h.commit((tx) => tx.appendEntry(resolved.c.id, { kind: "test.big", data: `blob-${i}:${"x".repeat(40_000)}` }), ctx);
    const all = (await resolved.c.entries({}, 2000, undefined, ctx)).items;
    const total = all.length;
    assert.ok(total >= 60, `fixture is over cap: ${total} entries`);

    const { res, frames } = stubRes();
    await agentStream(store, resolved, { query: {} } as never, res as never);
    const snapshot = frames().find((f) => f.type === "snapshot");
    assert.ok(snapshot, "initial snapshot delivered");
    const size = JSON.stringify(snapshot).length;
    assert.ok(size < SNAPSHOT_ENTRY_BUDGET + 2048, `stream snapshot frame bounded: ${size}`);
    const wire = (snapshot as Extract<Frame, { type: "snapshot" }>).snapshot;
    assert.ok(wire.entries.length < total);
    assert.deepEqual(wire.historyTruncated, { oldestDropped: all.at(-1)!.id, dropped: total - wire.entries.length });
    assert.equal(res.ended, undefined, "the stream was not killed by its initial frame");

    // A later commit still streams through: the connection stays alive.
    await resolved.h.commit((tx) => tx.appendEntry(resolved.c.id, { kind: "test.tail", data: "tail" }), ctx);
    await until(async () => frames().some((f) => f.type === "batch" || (f.type === "snapshot" && f !== snapshot)), 8000, "delta after bounded snapshot");
    assert.equal(res.ended, undefined);

    // The client assembles the full history through cursor paging (including the entry streamed as a delta).
    const finalAll = (await resolved.c.entries({}, 2000, undefined, ctx)).items;
    const seen: number[] = [];
    let next: string | undefined = undefined;
    for (let page = 0; page < 10; page++) {
      const p = await store.entries(resolved.c, next, 40);
      for (const entry of p.items) seen.push(entry.id);
      if (!p.next) break;
      next = p.next;
    }
    assert.deepEqual(seen.sort((a, b) => a - b), finalAll.map((e) => e.id).sort((a, b) => a - b));
    res.end();
    await until(async () => res.ended === true, 1000, "stream close");
  } finally {
    for (const opened of (store as unknown as { opened: Map<string, { harness: Harness }> }).opened.values())
      await opened.harness.close(ctx).catch(() => {});
    await t.cleanup();
  }
});

test("#162: a watch stopped between snapshot assembly and start() is re-acquired, not thrown", async () => {
  const t = await tempStore();
  const store = await t.open();
  try {
    const row = await store.create({ name: "Stopped", cwd: t.work, model: faux });
    const resolved = await store.resolveAgent(row.id, "main");
    const { res, frames } = stubRes();
    const c = withWatchQueue(resolved.c, [neverEnded()]);
    await agentStream(store, { ...resolved, c }, { query: {} } as never, res as never);
    assert.ok(frames().some((f) => f.type === "snapshot"), "snapshot still delivered after re-acquire");
    assert.ok(frames().every((f) => f.type !== "fault"), "no fault when the re-acquired watch is healthy");
    assert.equal(res.ended, undefined, "stream stays open");
    res.end();
  } finally {
    for (const opened of (store as unknown as { opened: Map<string, { harness: Harness }> }).opened.values())
      await opened.harness.close(ctx).catch(() => {});
    await t.cleanup();
  }
});

test("#162: a watch that cannot be started at all yields exactly one fault frame and a clean response end", async () => {
  const t = await tempStore();
  const store = await t.open();
  try {
    const row = await store.create({ name: "Faulting", cwd: t.work, model: faux });
    const resolved = await store.resolveAgent(row.id, "main");
    const { res, frames } = stubRes();
    const c = withWatchQueue(resolved.c, [neverEnded(), neverEnded()]);
    await agentStream(store, { ...resolved, c }, { query: {} } as never, res as never);
    const faults = frames().filter((f) => f.type === "fault");
    assert.equal(faults.length, 1, "exactly one fault frame");
    assert.match((faults[0] as Extract<Frame, { type: "fault" }>).error.message, /agent stream watch ended/);
    assert.equal(res.ended, true, "the response ends cleanly instead of throwing after headers");
  } finally {
    for (const opened of (store as unknown as { opened: Map<string, { harness: Harness }> }).opened.values())
      await opened.harness.close(ctx).catch(() => {});
    await t.cleanup();
  }
});

test("#162: startAgentWatch unit contract — start throw, one re-acquire, then one fault", async () => {
  const onCall: unknown[] = [];
  const faults: string[] = [];
  const logs: string[] = [];
  const ok: Partial<ConversationWatch> = {
    value: { docs: {}, entries: [] } as unknown as ConversationWatch["value"],
    start: () => void onCall.push("listening"),
    closed: new Promise<never>(() => {}),
    stop: async () => ({ kind: "stopped" as const }) as unknown as never,
  };
  const acquire = async () => ok as ConversationWatch;

  // A live handle starts on the first try.
  const live = await startAgentWatch(ok as ConversationWatch, acquire, () => void onCall.push("call"), (m: string) => faults.push(m), (m) => logs.push(m));
  assert.equal(live, ok);
  assert.deepEqual(onCall, ["listening"]);
  assert.equal(faults.length, 0);

  // One stopped handle: one re-acquire, still no fault.
  onCall.length = 0;
  const reAcquired = await startAgentWatch(neverEnded() as ConversationWatch, acquire, () => void onCall.push("call"), (m: string) => faults.push(m), (m) => logs.push(m));
  assert.equal(reAcquired, ok);
  assert.deepEqual(onCall, ["listening"]);
  assert.ok(logs.some((l) => l.includes("re-acquiring")));
  assert.equal(faults.length, 0);

  // Both handles dead: one fault, no throw.
  let acquisitions = 0;
  const fault = await startAgentWatch(
    neverEnded() as ConversationWatch,
    async () => (acquisitions++, neverEnded() as ConversationWatch),
    () => {},
    (m) => faults.push(m),
    (m) => logs.push(m),
  );
  assert.equal(fault, undefined);
  assert.equal(acquisitions, 1);
  assert.deepEqual(faults, ["agent stream watch ended: Watch is stopped"]);
  assert.ok(logs.some((l) => l.includes("faulting the stream")));
});
