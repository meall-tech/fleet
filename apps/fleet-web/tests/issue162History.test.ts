// Issue #162 (front-end half): the initial agent snapshot is bounded, so the chat must load older
// conversation history on scroll-up. Non-browser tests over the production paging logic: the
// /entries cursor contract, page filtering, AgentModel prepending, the pager's
// auto-load/cursor-advance/exhaustion/error lifecycle, scroll preservation math, and the SFC wiring
// (source-structure assertions, no rendered geometry).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { ref } from "vue";
import type { Page, WireEntry, WireSnapshotEvent } from "../../fleet-sdk/src/api.js";
import { AgentModel } from "../../fleet-sdk/src/models.js";
import {
  HISTORY_PAGE_LIMIT,
  createHistoryPaging,
  encodeHistoryCursor,
  pickOlder,
  restoreScrollTop,
  type HistoryDeps,
  type HistoryEntryFetcher,
} from "../apps/fleet-web-fe/src/client/history.js";

const entry = (id: number, text = `entry-${id}`): WireEntry => ({
  id,
  conversationId: 1,
  kind: "test.note",
  data: { text },
});

const snap = (entries: WireEntry[], truncated?: { oldestDropped: number; dropped: number }): WireSnapshotEvent =>
  ({
    type: "snapshot",
    entries,
    ...(truncated ? { historyTruncated: truncated } : {}),
    tools: [],
    nestedTools: [],
    compactions: [],
    inbox: [],
    agent: {},
    usage: { models: {}, tools: {} },
  }) as WireSnapshotEvent;

const flush = () => new Promise<void>((r) => setTimeout(r, 0));

// ------------------------------------------------------------------ cursor + helpers

test("#162 FE: the history cursor is base64url of {after, order:'descending'} — the device's own scan continuation", () => {
  const encoded = encodeHistoryCursor(42);
  assert.ok(/^[A-Za-z0-9_-]+$/.test(encoded), "base64url alphabet, no padding");
  const decoded = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8"));
  assert.deepEqual(decoded, { after: 42, order: "descending" });
  // Backwards decode: the FE must hand the endpoint exactly what the backend's decodeCursor expects.
  assert.equal(Buffer.from(encodeHistoryCursor(1), "base64url").toString("utf8"), '{"after":1,"order":"descending"}');
});

test("#162 FE: pickOlder keeps only strictly older, not-yet-held entries", () => {
  const page: WireEntry[] = [entry(4), entry(3), entry(2), entry(1)];
  assert.deepEqual(pickOlder(page, 3, new Set()).map((e) => e.id), [2, 1]);
  assert.deepEqual(pickOlder(page, 3, new Set([1])).map((e) => e.id), [2]);
  assert.deepEqual(pickOlder(page, 3, new Set([1, 2])), [], "a fully-held page contributes nothing");
  assert.deepEqual(pickOlder(page, undefined, new Set()), [], "no rendered window: nothing to prepend");
  assert.deepEqual(pickOlder([entry(5)], 3, new Set()), [], "concurrent newer entries are dropped, never duplicated");
});

test("#162 FE: scroll preservation advances scrollTop by exactly the prepended growth", () => {
  assert.equal(restoreScrollTop(5000, 4500, 5200), 4700, "content grew by 200 → stay on the same content");
  assert.equal(restoreScrollTop(5000, 4500, 5000), 4500, "no growth: position unchanged");
  assert.equal(restoreScrollTop(5000, 0, 5200), 200, "reading the very top keeps the top content visible");
  assert.equal(restoreScrollTop(5200, 100, 5000), 100, "a collapsed layout never scrolls below zero");
});

// ------------------------------------------------------------------ AgentModel prepending

test("#162 FE: AgentModel.prependHistory merges fetched pages below the rendered window", () => {
  const model = new AgentModel();
  model.apply({
    type: "snapshot",
    inbox: [],
    snapshot: snap([entry(8), entry(9), entry(10)], { oldestDropped: 1, dropped: 7 }),
  } as never);
  assert.deepEqual(model.state.historyTruncated, { oldestDropped: 1, dropped: 7 }, "the truncation marker is exposed");

  assert.equal(model.prependHistory([entry(6), entry(7), entry(8)]), 2, "the already-held newest entry is not re-added");
  assert.equal(model.prependHistory([entry(6), entry(5)]), 1, "an overlapping re-fetched page adds nothing twice");
  assert.deepEqual(model.state.entries.map((e) => e.id), [5, 6, 7, 8, 9, 10], "older pages sort in by id");

  // Head markers in fetched pages must NOT re-trigger the live-head prune (these are transcript
  // history below the live head, not a new context head).
  assert.equal(model.prependHistory([{ ...entry(4), kind: "pi.reset", head: 8 }]), 1);
  assert.deepEqual(model.state.entries.map((e) => e.id), [4, 5, 6, 7, 8, 9, 10]);

  assert.equal(new AgentModel().prependHistory([entry(0)]), 0, "an empty rendered window prepends nothing");
});

// ------------------------------------------------------------------ pager lifecycle

interface FakePage {
  items: WireEntry[];
  next?: string;
}
function fakeFetcher(pages: FakePage[], seen: { cursors: string[]; limits: number[] } = { cursors: [], limits: [] }): HistoryEntryFetcher {
  let i = 0;
  return {
    entries: async ({ cursor, limit }) => {
      seen.cursors.push(cursor ?? "");
      seen.limits.push(limit ?? -1);
      const page = pages[Math.min(i++, pages.length - 1)];
      if (!page) throw new Error("no page");
      return page;
    },
  };
}

function pagerHarness(
  pages: FakePage[],
  initial: WireEntry[],
  options: { truncated?: { oldestDropped: number; dropped: number }; resetKey?: string } = {},
) {
  const model = new AgentModel();
  // The initial snapshot lands AFTER the pager exists (as in production): the auto-load watch and
  // the reset watch must both be live when it arrives.
  const applySnapshot = () =>
    void model.apply({ type: "snapshot", inbox: [], snapshot: snap(initial, options.truncated) } as never);
  const seen = { cursors: [] as string[], limits: [] as number[] };
  // Vue reactivity over the plain model: the production state getter is a computed that re-evaluates
  // on the model's version counter; the harness mirrors that with a ref bumped on every emit.
  const version = ref(0);
  model.subscribe(() => version.value++);
  const key = ref(options.resetKey ?? "agent-1:1");
  const fetcher = fakeFetcher(pages, seen);
  const deps: HistoryDeps = {
    handle: () => fetcher,
    state: () => (version.value, model.state),
    prepend: (entries) => model.prependHistory(entries),
    resetKey: () => key.value,
  };
  const pager = createHistoryPaging(deps);
  applySnapshot();
  return { model, pager, seen, key };
}

test("#162 FE: the pager auto-loads a page when a fresh snapshot reports truncation", async () => {
  const { pager, seen } = pagerHarness([{
    items: [entry(7), entry(6)],
    next: encodeHistoryCursor(6),
  }], [entry(8), entry(9), entry(10)], { truncated: { oldestDropped: 1, dropped: 7 } });
  await flush();
  await flush();
  assert.deepEqual(seen.cursors, [encodeHistoryCursor(8)], "first cursor is the oldest rendered entry id");
  assert.deepEqual(seen.limits, [HISTORY_PAGE_LIMIT]);
  assert.equal(pager.started.value, true);
  assert.equal(pager.done.value, false, "a continuation exists: not yet at the start");
});

test("#162 FE: the pager walks pages by the server cursor until the start is reached", async () => {
  const { pager, model, seen } = pagerHarness(
    [
      { items: [entry(7), entry(6)], next: encodeHistoryCursor(6) },
      { items: [entry(5)], next: encodeHistoryCursor(5) },
      { items: [entry(1), entry(2)] }, // oldest page: no continuation
    ],
    [entry(8)],
    { truncated: { oldestDropped: 1, dropped: 7 } },
  );
  await flush();
  await flush();
  assert.deepEqual(seen.cursors, [encodeHistoryCursor(8)], "one auto-loaded page: the oldest rendered entry is the cursor");
  await pager.loadOlder();
  assert.deepEqual(seen.cursors, [encodeHistoryCursor(8), encodeHistoryCursor(6)], "cursor advances to the served continuation");
  await pager.loadOlder();
  assert.deepEqual(seen.cursors[2], encodeHistoryCursor(5));
  assert.equal(pager.done.value, true, "no continuation → the start of the conversation is reached");
  assert.deepEqual(model.state.entries.map((e) => e.id), [1, 2, 5, 6, 7, 8], "full history assembled above the live window");
  // Exhausted: further loads are no-ops.
  await pager.loadOlder();
  assert.equal(seen.cursors.length, 3);
});

test("#162 FE: a failed page surfaces one error and stays retryable — Retry re-invokes the fetcher", async () => {
  const model = new AgentModel();
  const version = ref(0);
  model.subscribe(() => version.value++);
  const key = ref("agent-1:1");
  const seen = { cursors: [] as string[] };
  const failing: HistoryEntryFetcher = {
    entries: async ({ cursor }) => {
      seen.cursors.push(cursor ?? "");
      throw new Error("device offline");
    },
  };
  const deps: HistoryDeps = {
    handle: () => failing,
    state: () => (version.value, model.state),
    prepend: (entries) => model.prependHistory(entries),
    resetKey: () => key.value,
  };
  const pager = createHistoryPaging(deps);
  model.apply({
    type: "snapshot", inbox: [],
    snapshot: snap([entry(3), entry(4)]), // no truncation marker: only explicit loads drive this test
  } as never);
  await pager.loadOlder();
  assert.equal(pager.error.value, "device offline");
  assert.equal(pager.done.value, false, "a failed page must NOT mark exhaustion — the start was never reached");
  assert.deepEqual(model.state.entries.map((e) => e.id), [3, 4], "nothing was prepended");

  // The retry affordance is observable and re-invokes the fetcher on the same (first) cursor.
  assert.equal(pager.error.value, "device offline", "the error/retry state stays rendered after failure");
  const succeeding: HistoryEntryFetcher = {
    entries: async ({ cursor }) => {
      seen.cursors.push(cursor ?? "");
      return { items: [entry(1), entry(2)], next: undefined };
    },
  };
  deps.handle = () => succeeding;
  await pager.loadOlder();
  assert.deepEqual(seen.cursors, [encodeHistoryCursor(3), encodeHistoryCursor(3)], "a retry re-invokes the fetcher with the same cursor");
  assert.deepEqual(model.state.entries.map((e) => e.id), [1, 2, 3, 4], "the retried page prepends");
  assert.equal(pager.error.value, "", "a successful retry clears the error");

  // Exhaustion still terminates paging, and a fresh snapshot (new epoch) re-arms it.
  await pager.loadOlder();
  assert.deepEqual(seen.cursors.length, 2, "done: further loads are no-ops");
  assert.equal(pager.done.value, true, "next===undefined → the start of the conversation is reached");
  key.value = "agent-1:2";
  await flush();
  assert.equal(pager.error.value, "");
  assert.equal(pager.done.value, false, "re-armed after a snapshot reset");
});

test("#162 FE: a failed page never shows the start-reached marker, and history-start renders only on true exhaustion", async () => {
  const model = new AgentModel();
  const version = ref(0);
  model.subscribe(() => version.value++);
  const key = ref("agent-1:1");
  const seen = { cursors: [] as string[] };
  let failing = true;
  const deps: HistoryDeps = {
    handle: () => ({
      entries: async ({ cursor }) => {
        seen.cursors.push(cursor ?? "");
        if (failing) throw new Error("device offline");
        return { items: [entry(1), entry(2)], next: undefined };
      },
    }),
    state: () => (version.value, model.state),
    prepend: (entries) => model.prependHistory(entries),
    resetKey: () => key.value,
  };
  const pager = createHistoryPaging(deps);
  model.apply({
    type: "snapshot", inbox: [],
    snapshot: snap([entry(3), entry(4)], { oldestDropped: 1, dropped: 2 }),
  } as never);
  await pager.loadOlder();
  assert.equal(pager.error.value, "device offline");
  assert.equal(pager.done.value, false, "failure: history-start must NOT be shown for an unreached start");
  failing = false;
  await pager.loadOlder();
  assert.equal(pager.done.value, true, "retry succeeds and reaches the true start");
});

test("#162 FE: the pager is idle without a truncating snapshot, a selection or rendered entries", async () => {
  const { pager, seen } = pagerHarness([{ items: [entry(2)] }], [entry(3), entry(4)]);
  await flush(); await flush();
  assert.equal(seen.cursors.length, 0, "no truncation marker → no automatic fetch");
  assert.equal(pager.started.value, false);
  const empty = pagerHarness([{ items: [entry(0)] }], [], { truncated: { oldestDropped: 1, dropped: 2 } });
  await flush(); await flush();
  assert.equal(empty.seen.cursors.length, 0, "nothing rendered: nothing to page from");
  await empty.pager.loadOlder();
  assert.equal(empty.seen.cursors.length, 0);
});

// ------------------------------------------------------------------ SFC wiring (source structure)

const require_ = createRequire(import.meta.url);
const FE = new URL("../apps/fleet-web-fe/", import.meta.url);
const read = (f: string) => readFile(new URL(f, FE), "utf8");

test("#162 FE: the chat wires scroll-up history loading and preserves the reader's position", async () => {
  const view = await read("src/components/AgentView.vue");
  // The scroll handler feeds both the existing pin heuristic and the top-of-page loader.
  assert.match(view, /@scroll\.passive="onChatScroll"/);
  assert.match(view, /function maybeLoadOlder\(\)/);
  assert.match(view, /el\.scrollTop > 0\) return/, "the loader triggers at the very top of the transcript");
  assert.match(view, /historyPaging\.done\.value \|\| historyPaging\.loading\.value\) return/, "exhausted or in-flight loads are no-ops");
  assert.match(view, /void loadOlderHistory\(\)/);
  // Retryability: the error/retry block is rendered independently of the exhaustion condition, and
  // history-start is shown only on true exhaustion (next===undefined), never after a failure.
  assert.match(view, /items\.length && historyPaging\.error\.value[^\n]*data-testid="history-loader"/);
  assert.match(view, /data-testid="history-error"/);
  assert.match(view, /v-else-if="items\.length && !historyPaging\.done\.value"/);
  // The top-of-transcript affordance: loader / retry / start-reached, all observable by testid.
  assert.match(view, /data-testid="history-loader"/);
  assert.match(view, /data-testid="history-load-older"/);
  assert.match(view, /data-testid="history-loading"/);
  assert.match(view, /data-testid="history-start"/);
  assert.match(view, /Start of conversation/);
  // The chat scope owns the preserved-scroll wrapper around the pager.
  const chat = await read("src/client/chat.ts");
  assert.match(chat, /createHistoryPaging\(/);
  assert.match(chat, /loadOlderPreservingScroll\(historyPaging/, "the chat loads older pages without jumping");
  const history = await read("src/client/history.ts");
  assert.match(history, /restoreScrollTop\(before\.height, before\.top, after\.scrollHeight\)/);
});

test("#162 FE: the loader and start-reached markers are styled", async () => {
  const css = await read("src/style.css");
  assert.match(css, /\.history-loader,\s*\.history-start \{/, "both markers share the transcript-top styling");
  assert.match(css, /\.history-start \{/);
});
