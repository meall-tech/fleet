// Issue #114: post-PWA stream regressions. Non-browser unit tests over the production helpers:
// per-doc docs delivery isolation (one hung agentDoc must not block the other docs, timeout logged, last good value
// served), ended-watch detection before start(), and the job-state sanitizer that keeps non-finite numbers out of
// pi-durable's strict JSON transaction.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { Frame } from "../../fleet-sdk/src/api.js";
import { sanitizeInPlace } from "../src/jobs.js";
import { coalesce, describeWatchEnd, docDelivery, ifWatchEnded, withTimeout } from "../src/streams.js";

type DocFrame = Extract<Frame, { type: "doc" }>;

const stubSse = () => {
  const frames: DocFrame[] = [];
  const last = new Map<string, string>();
  return {
    frames,
    sendIfChanged(_key: string, frame: Frame) {
      const json = JSON.stringify(frame);
      if (last.get(frame.type === "doc" ? `doc:${frame.kind}` : _key) === json) return;
      last.set(`doc:${frame.type === "doc" ? frame.kind : _key}`, json);
      if (frame.type === "doc") frames.push(frame);
    },
  };
};

const silenceErrors = () => {
  const lines: string[] = [];
  const original = console.error;
  console.error = (...args: unknown[]) => lines.push(args.map(String).join(" "));
  return { lines, restore: () => (console.error = original) };
};

test("#114: one hanging agentDoc must not block the other docs; timeout path logs; last good value is served", async () => {
  const sse = stubSse();
  const { lines, restore } = silenceErrors();
  try {
    let hungCalls = 0;
    const delivery = docDelivery(sse, ["demo.job-runs", "demo.workspace"], async (kind) => {
      if (kind === "demo.job-runs") {
        hungCalls++;
        return new Promise<never>(() => {}); // the stuck agentDoc read seen live
      }
      return { hello: kind };
    }, 20);
    await delivery.deliverAll();
    // The healthy doc still arrived while the other hung: no cross-doc blocking.
    assert.deepEqual(sse.frames.map((f) => f.kind), ["demo.workspace"]);
    assert.equal(hungCalls, 1);
    assert.ok(lines.some((l) => l.includes("[Fleet backend] stream doc demo.job-runs timed out")), `log lines: ${lines.join(" | ")}`);
    // Commit-driven resends stay isolated: the hung doc is re-attempted, the healthy one only re-sends on change.
    let value = 1;
    const again = docDelivery(sse, ["demo.job-runs", "demo.workspace"], async (kind) => (kind === "demo.workspace" ? { n: value++ } : new Promise<never>(() => {})), 20);
    await again.deliverAll();
    const workspaceFrames = sse.frames.filter((f) => f.kind === "demo.workspace");
    assert.deepEqual(workspaceFrames[0].value, { hello: "demo.workspace" });
    assert.equal((workspaceFrames[1].value as { n: number }).n, 1);
    // No doc kind starves another: only the timeout log, not a "stream update failed" coalesce catch.
    assert.ok(lines.every((l) => !l.includes("stream update failed")));
  } finally {
    restore();
  }
});

test("#114: docDelivery serves the last known value for a doc whose read now hangs, per doc", async () => {
  const sse = stubSse();
  let hang = false;
  const value = { counts: { running: 1 }, items: {} };
  const delivery = docDelivery(sse, ["demo.job-runs"], async () => (hang ? new Promise<never>(() => {}) : value), 20);
  await delivery.deliverAll();
  assert.equal(sse.frames.length, 1);
  hang = true;
  await delivery.deliverAll();
  // The viewer keeps the last stored value instead of losing the document entirely.
  assert.equal(sse.frames.length, 1);
  assert.deepEqual((sse.frames[0].value as typeof value).counts, { running: 1 });
});

test("#114: withTimeout rejects a promise that never settles, and passes settled values through", async () => {
  const { lines, restore } = silenceErrors();
  try {
    await assert.rejects(withTimeout(new Promise<never>(() => {}), 10), /timed out after 10ms/);
    assert.equal(await withTimeout(Promise.resolve("value"), 10_000), "value");
  } finally {
    restore();
  }
  assert.ok(lines.length === 0);
});

test("#114: an ended watch handle is detected before start(), a live one yields undefined", async () => {
  const end = { kind: "listener_error", error: new Error("Watch is stopped") } as const;
  assert.equal(await ifWatchEnded({ closed: Promise.resolve(end) }), end);
  assert.equal(await ifWatchEnded({ closed: new Promise<never>(() => {}) }), undefined);
    const stopped = { kind: "stopped" } as const;
  assert.equal(await ifWatchEnded({ closed: Promise.resolve(stopped) }), stopped);
  assert.match(describeWatchEnd(end), /listener_error: Watch is stopped/);
  assert.equal(describeWatchEnd({ kind: "ended" }), "ended");
});

test("#114: job state sanitizer strips NaN/Infinity in place, nested, without touching finite data", () => {
  const value = {
    ok: 1,
    nan: NaN,
    inf: Infinity,
    negInf: -Infinity,
    nested: { deep: [1, NaN, { x: Infinity, s: "text" }], finite: 0.5 },
    list: [Infinity, { gone: NaN }],
    text: "Infinity",
  } as unknown as Record<string, unknown>;
  const out = sanitizeInPlace(value) as typeof value;
  assert.equal(out.ok, 1);
  assert.equal(out.nan, null);
  assert.equal(out.inf, null);
  assert.equal(out.negInf, null);
  const nested = out.nested as { deep: unknown[]; finite: number };
  assert.equal(nested.deep[1], null);
  assert.equal((nested.deep[2] as { x: unknown }).x, null);
  assert.equal((nested.deep[2] as { s: string }).s, "text");
  assert.equal(nested.finite, 0.5);
  assert.deepEqual((out.list as unknown[])[1], { gone: null });
  assert.equal(out.text, "Infinity");
  // Circular-free deep values stay structurally equal.
  assert.equal((out.list as unknown[])[0], null);
});

test("#114: job state staging is sanitized before pi-durable transactions (source wiring)", async () => {
  const source = await (await import("node:fs/promises")).readFile(new URL("../src/jobs.ts", import.meta.url), "utf8");
  assert.match(source, /saveState: \(path, value\) =>[\s\S]*?plain\(value\)/, "shared-state saveState stages a strict-JSON safe value");
  assert.match(source, /fn\(current, current\.phases\[index\]\);\s*\n\s*sanitizeInPlace\(current\);/, "run record staging is sanitized in place");
  assert.match(source, /checkpoint: \{ phase: next\.id, iteration: 0, data: sanitizeInPlace\(plain\(data\)\) \}/, "phase checkpoint data is sanitized");
});

test("#114: coalesce still triggers at most one run at a time and catches up on later triggers", async () => {
  const { lines, restore } = silenceErrors();
  try {
    let runs = 0;
    let gate = Promise.resolve();
    const push = coalesce(async () => {
      runs++;
      await gate;
      if (runs === 2) throw new Error("boom");
    }, 5);
    void push.now();
    push();
    push();
    gate = new Promise((r) => setTimeout(r, 30));
    await new Promise((r) => setTimeout(r, 60));
    assert.equal(runs, 2, "second call folded, third catches up once");
    assert.ok(lines.some((l) => l.includes("stream update failed")), "the failed catch-up run is logged");
  } finally {
    restore();
  }
});
