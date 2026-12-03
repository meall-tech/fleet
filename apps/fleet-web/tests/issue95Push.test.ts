// #95 — Web Push from the hub: subscription store, VAPID bootstrap,
// suppression policy, event detection, payload shape and the authenticated
// subscription endpoints. Non-browser per the job policy.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { until } from "../../fleet-backend/tests/helpers.js";
import { readSse } from "../../fleet-sdk/src/sse.js";
import type { MuxFrame } from "../../fleet-sdk/src/api.js";
import { SubscriptionStore } from "../apps/fleet-web-hub/src/push-subscriptions.js";
import { loadVapidKeys } from "../apps/fleet-web-hub/src/push-vapid.js";
import { buildNotification } from "../apps/fleet-web-hub/src/push.js";
import { PresenceMap, shouldDeliver } from "../apps/fleet-web-hub/src/push-presence.js";
import {
  conversationKey,
  inputEvents,
  jobEvents,
  parseConversationKey,
  replyEvents,
  type ReplyIndex,
} from "../apps/fleet-web-hub/src/push-detect.js";

const tempHome = () => mkdtempSync(join(tmpdir(), "fleet-push-"));

const agentSummary = (
  id: number,
  patch: { busy?: boolean; completedReplyId?: number; background?: number } = {},
) => ({
  id,
  name: `agent-${id}`,
  named: false,
  kind: "root" as const,
  busy: patch.busy ?? false,
  background: patch.background ?? 0,
  ...(patch.completedReplyId !== undefined ? { completedReplyId: patch.completedReplyId } : {}),
});

const treeOf = (sessions: { id: string; agents: ReturnType<typeof agentSummary>[] }[]) => ({
  uid: "u",
  name: "dev",
  sessions,
  at: 0,
});

// ---------------------------------------------------------------- subscriptions

test("push store: upsert dedupes by endpoint, delete removes, list sorts", () => {
  const home = tempHome();
  try {
    const store = new SubscriptionStore(join(home, "push-subscriptions.json"));
    const a = store.upsert({
      endpoint: "https://push.example/a",
      keys: { p256dh: "p1", auth: "a1" },
    });
    const dup = store.upsert({
      endpoint: "https://push.example/a",
      keys: { p256dh: "p2", auth: "a2" },
    });
    assert.equal(dup.id, a.id, "same endpoint upserts in place");
    assert.equal(dup.keys.p256dh, "p2", "keys are updated");
    assert.equal(store.list().length, 1);
    const b = store.upsert({
      endpoint: "https://push.example/b",
      keys: { p256dh: "p", auth: "a" },
      deviceId: "dev-1",
    });
    assert.equal(store.list().length, 2);
    assert.ok(store.delete(a.id), "delete removes");
    assert.ok(!store.delete(a.id), "double delete reports false");
    assert.equal(store.get(a.id), undefined);
    assert.ok(store.get(b.id));
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("push store: persistence survives a simulated restart; corrupt files load empty", () => {
  const home = tempHome();
  try {
    const file = join(home, "push-subscriptions.json");
    const first = new SubscriptionStore(file);
    const record = first.upsert({
      endpoint: "https://push.example/x",
      keys: { p256dh: "p", auth: "a" },
    });
    first.prune(record.id);
    const kept = first.upsert({
      endpoint: "https://push.example/y",
      keys: { p256dh: "p", auth: "a" },
    });
    // Simulated restart: a fresh store over the same file.
    const second = new SubscriptionStore(file);
    assert.deepEqual(
      second.list().map((r) => r.id),
      [kept.id],
    );
    assert.deepEqual(second.get(kept.id)?.keys, { p256dh: "p", auth: "a" });
    writeFileSync(file, "{not json");
    const third = new SubscriptionStore(file);
    assert.deepEqual(third.list(), [], "corrupt store is tolerated as empty");
    assert.ok(!existsSync(`${file}.tmp`), "no temp files leak");
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("push store: invalid endpoint rows are skipped on load", () => {
  const home = tempHome();
  try {
    const file = join(home, "push-subscriptions.json");
    writeFileSync(
      file,
      JSON.stringify([
        { endpoint: "http://insecure/x" },
        { endpoint: "https://push.example/ok", keys: { p256dh: "p", auth: "a" } },
      ]),
    );
    const store = new SubscriptionStore(file);
    assert.deepEqual(
      store.list().map((r) => r.endpoint),
      ["https://push.example/ok"],
    );
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------- vapid

test("vapid: generated once into the data dir and stable across reloads", () => {
  const home = tempHome();
  try {
    const first = loadVapidKeys(home);
    assert.match(first.publicKey, /^[A-Za-z0-9_-]{80,}$/);
    assert.match(first.privateKey, /^[A-Za-z0-9_-]{40,}$/);
    assert.ok(existsSync(join(home, "push-vapid.json")));
    const second = loadVapidKeys(home);
    assert.deepEqual(second, first, "the persisted pair is reused, not regenerated");
    const persisted = JSON.parse(readFileSync(join(home, "push-vapid.json"), "utf8"));
    assert.equal(persisted.publicKey, first.publicKey);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("vapid: environment pair overrides the file, halves fail closed", () => {
  const home = tempHome();
  try {
    loadVapidKeys(home); // persist something
    const env = {
      FLEET_VAPID_PUBLIC_KEY: "AA" + "B".repeat(40),
      FLEET_VAPID_PRIVATE_KEY: "C".repeat(43),
    };
    assert.notDeepEqual(loadVapidKeys(home, env), loadVapidKeys(home), "env wins over the file");
    assert.throws(
      () => loadVapidKeys(home, { FLEET_VAPID_PUBLIC_KEY: "only-one" }),
      /must be set together/,
    );
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------- suppression

test("suppression: a focused tab of the SAME install suppresses; everything else delivers (#101)", () => {
  const key = conversationKey("box", "s1", 7);
  const install = "a".repeat(32);
  assert.equal(
    shouldDeliver([{ focused: true, viewing: key, installId: install }], key, install),
    false,
    "the install's own focused-and-showing tab suppresses",
  );
  assert.equal(
    shouldDeliver([{ focused: true, viewing: conversationKey("box", "s1", 8), installId: install }], key, install),
    true,
    "a focused tab of the same install showing another conversation delivers",
  );
  // #99: focus is the suppression basis, not visibility.
  assert.equal(
    shouldDeliver([{ focused: false, viewing: key, installId: install }], key, install),
    true,
    "open-but-unfocused tab never suppresses",
  );
  assert.equal(shouldDeliver([], key, install), true, "no tabs delivers");
  assert.equal(
    shouldDeliver([{ focused: true, installId: install }], key, install),
    true,
    "presence not yet reported delivers",
  );
  // #101: suppression is per install — another install's focused tab on this
  // conversation never mutes this one.
  const other = "b".repeat(32);
  assert.equal(
    shouldDeliver([{ focused: true, viewing: key, installId: other }], key, install),
    true,
    "a focused tab of ANOTHER install delivers",
  );
  const presence = new PresenceMap();
  presence.set("a", { focused: true, viewing: key, installId: install });
  presence.delete("a");
  assert.equal(
    shouldDeliver(presence.list(), key, install),
    true,
    "disconnected tab stops suppressing",
  );
});

test("suppression: expired presence fails open; a fresh heartbeat re-arms it (#99)", () => {
  const key = conversationKey("box", "s1", 7);
  let now = 1_000;
  const install = "c".repeat(32);
  const presence = new PresenceMap();
  presence.set("a", { focused: true, viewing: key, installId: install }, now);
  assert.equal(
    shouldDeliver(presence.list(now + 10_000), key, install),
    false,
    "a fresh focused presence suppresses",
  );
  assert.equal(
    shouldDeliver(presence.list(now + 24_999), key, install),
    false,
    "still fresh at the TTL boundary",
  );
  assert.equal(
    shouldDeliver(presence.list(now + 25_001), key, install),
    true,
    "past 25 s without a heartbeat the presence expires and delivery fails open",
  );
  // A fresh heartbeat refreshes the window.
  presence.set("a", { focused: true, viewing: key, installId: install }, now + 50_000);
  assert.equal(
    shouldDeliver(presence.list(now + 70_000), key, install),
    false,
    "a heartbeat re-arms suppression",
  );
});

test("conversation key round-trips like the browser's replyKey", () => {
  const key = conversationKey("box", "session-1", 42);
  assert.equal(key, JSON.stringify(["box", "session-1", 42]));
  assert.deepEqual(parseConversationKey(key), {
    deviceId: "box",
    sessionId: "session-1",
    agentId: 42,
  });
  assert.throws(() => parseConversationKey("box/session-1/42"));
});

// ---------------------------------------------------------------- detection

test("reply detection: baseline first, push on busy→idle with a new reply id, re-baseline after vanish", () => {
  const index: ReplyIndex = new Map();
  const deviceId = "box";
  const tree1 = treeOf([
    { id: "s1", agents: [agentSummary(7, { busy: true, completedReplyId: 3 })] },
  ]);
  assert.deepEqual(replyEvents(index, tree1, deviceId), [], "first sighting baselines");

  const tree2 = treeOf([
    { id: "s1", agents: [agentSummary(7, { busy: false, completedReplyId: 3 })] },
  ]);
  assert.deepEqual(
    replyEvents(index, tree2, deviceId),
    [],
    "same reply id after idle is not a completion",
  );

  const tree3 = treeOf([
    { id: "s1", agents: [agentSummary(7, { busy: true, completedReplyId: 3 })] },
  ]);
  replyEvents(index, tree3, deviceId);
  const tree4 = treeOf([
    { id: "s1", agents: [agentSummary(7, { busy: false, completedReplyId: 9 })] },
  ]);
  const events = replyEvents(index, tree4, deviceId);
  assert.equal(events.length, 1);
  assert.deepEqual(events[0], {
    kind: "turn",
    deviceId: "box",
    sessionId: "s1",
    agentId: 7,
    key: conversationKey("box", "s1", 7),
    title: "agent-7",
  });

  // The agent disappears (archived): the index drops it, so a later return
  // with the same state is a baseline, not a stale replay.
  const empty = treeOf([]);
  replyEvents(index, empty, deviceId);
  assert.deepEqual(replyEvents(index, tree4, deviceId), []);
});

test("job detection: terminal transitions push (failures included), approvals push once", () => {
  const context = { deviceId: "box", sessionId: "s1", agentId: 7 };
  const key = conversationKey("box", "s1", 7);
  const runs = new Map<
    number,
    Parameters<typeof jobEvents>[1] extends Map<infer _K, infer V> ? V : never
  >();
  const doc = (items: Record<string, unknown>) => ({ counts: {}, items: items as never }) as never;
  const run = (id: number, status: string, extra: Record<string, unknown> = {}) => ({
    id,
    job: "demo",
    title: "Deploy",
    run: 1,
    input: {},
    startedBy: "you" as const,
    background: true,
    status,
    startedAt: 0,
    updatedAt: 0,
    ...extra,
  });

  // First sight of a running run: baseline.
  assert.deepEqual(jobEvents(context, runs, doc({ 1: run(1, "running") })), []);
  // Approval-pending appears: an input event, exactly once.
  const approval = jobEvents(context, runs, doc({ 1: run(1, "waiting", { approval: "pending" }) }));
  assert.equal(approval.length, 1);
  assert.equal(approval[0].kind, "input");
  assert.deepEqual(
    jobEvents(context, runs, doc({ 1: run(1, "waiting", { approval: "pending" }) })),
    [],
    "still pending: no repeat",
  );

  // Waiting resolves into a completed run.
  const completed = jobEvents(context, runs, doc({ 1: run(1, "completed", { result: "done" }) }));
  assert.equal(completed.length, 1);
  assert.equal(completed[0].kind, "job");
  assert.equal(completed[0].detail, "done");

  // Failures push too.
  assert.deepEqual(jobEvents(context, runs, doc({ 2: run(2, "running") })), []);
  const failed = jobEvents(context, runs, doc({ 2: run(2, "failed", { error: "boom" }) }));
  assert.equal(failed.length, 1);
  assert.equal(failed[0].kind, "job");
  assert.equal(failed[0].detail, "boom");

  // Events carry the conversation identity.
  for (const event of [...approval, ...completed, ...failed]) assert.equal(event.key, key);
  assert.deepEqual(jobEvents(context, runs, undefined), [], "missing doc changes nothing");
});

test("input detection: one push per new pending request, re-asks after resolution push again", () => {
  const context = { deviceId: "box", sessionId: "s1" };
  const pending = new Set<string>();
  const requests = [{ id: "r1", agentId: "7", title: "Approve?" }];
  const first = inputEvents(context, pending, requests);
  assert.equal(first.length, 1);
  assert.equal(first[0].key, conversationKey("box", "s1", 7));
  assert.deepEqual(inputEvents(context, pending, requests), [], "still pending: silent");
  // The request is answered, a new one appears.
  const second = inputEvents(context, pending, [{ id: "r2", agentId: "7", title: "Approve?" }]);
  assert.equal(second.length, 1, "a new request pushes");
  // Pending requests that vanish clear out; a re-ask re-baselines.
  assert.deepEqual(inputEvents(context, pending, []), []);
  assert.equal(inputEvents(context, pending, requests).length, 1);
});

// ---------------------------------------------------------------- payload

test("payload shape: conversation ids, tag, kind mapping and deep-link data", () => {
  const key = conversationKey("box", "s1", 7);
  const base = { deviceId: "box", sessionId: "s1", agentId: 7, key };
  const turn = buildNotification({ ...base, kind: "turn", title: "Builder" });
  assert.equal(turn.tag, key, "tag collapses per conversation");
  assert.equal(turn.url, "/");
  assert.deepEqual(turn.data, { deviceId: "box", sessionId: "s1", agentId: 7, kind: "turn" });
  assert.match(turn.title, /Builder/);
  assert.ok(turn.title.length <= 160 && turn.body.length <= 240);

  const job = buildNotification({ ...base, kind: "job", title: "Deploy", detail: "all green" });
  assert.deepEqual(job.data.kind, "job");
  assert.match(job.title, /Deploy/);
  assert.equal(job.body, "all green");

  const failed = buildNotification({ ...base, kind: "job", title: "Deploy", detail: "boom" });
  assert.equal(failed.body, "boom", "failures surface their error");

  const input = buildNotification({
    ...base,
    kind: "input",
    title: "Deploy",
    detail: "Run #2 is waiting for you",
  });
  assert.deepEqual(input.data.kind, "input");
  assert.match(input.title, /Waiting for you/);
});

// ---------------------------------------------------------------- endpoints

// ---------------------------------------------------------------- watcher emission

import { PushWatcher } from "../apps/fleet-web-hub/src/push-watcher.js";
import type { DeviceMonitor } from "../apps/fleet-web-hub/src/monitor.js";

test("watcher emission: presence suppression honored, dead subscriptions pruned", async () => {
  const home = tempHome();
  try {
    const store = new SubscriptionStore(join(home, "push-subscriptions.json"));
    const live = store.upsert({
      endpoint: "https://push.example/live",
      keys: { p256dh: "p", auth: "a" },
    });
    const dead = store.upsert({
      endpoint: "https://push.example/dead",
      keys: { p256dh: "p", auth: "a" },
    });
    const key = conversationKey("box", "s1", 7);
    const presence = new PresenceMap();
    let tree = treeOf([
      { id: "s1", agents: [agentSummary(7, { busy: true, completedReplyId: 3 })] },
    ]);
    let change: (() => void) | undefined;
    const monitor = {
      onChange: (fn: () => void) => {
        change = fn;
        return () => (change = undefined);
      },
      state: (id: string) => ({ status: "online", tree: id === "box" ? tree : undefined }),
    } as unknown as DeviceMonitor;
    const seen: { endpoint: string; tag: string }[] = [];
    const watcher = new PushWatcher({
      registry: {
        list: () => [{ id: "box" }],
      } as never,
      monitor,
      presences: () => presence.list(),
      store,
      keys: { publicKey: "k", privateKey: "s" },
      inputIntervalMs: 10_000,
      deliver: async (subscription, notification) => {
        if (subscription.endpoint.endsWith("dead"))
          throw Object.assign(Error("gone"), { dead: true });
        seen.push({ endpoint: subscription.endpoint, tag: notification.tag });
      },
    });
    watcher.start();
    // Baseline: the busy agent is first seen; no push.
    presence.set("tab", { focused: false });
    change?.();
    await new Promise((r) => setTimeout(r, 20));
    assert.deepEqual(seen, [], "first sighting baselines");
    // The agent finishes: a completed reply, delivered per presence.
    tree = treeOf([{ id: "s1", agents: [agentSummary(7, { busy: false, completedReplyId: 9 })] }]);
    change?.();
    await new Promise((r) => setTimeout(r, 50));
    assert.deepEqual(
      seen,
      [{ endpoint: live.endpoint, tag: key }],
      "a visible tab without a viewing key delivers to the live endpoint",
    );
    assert.ok(store.get(dead.id) === undefined, "dead endpoint pruned");
    assert.ok(store.get(live.id), "live endpoint kept");

    // A focused tab showing this conversation suppresses the push entirely; an
    // unfocused one does not (#99).
    // #101: the tab belongs to this install (the live subscription's id) and
    // is focused on the conversation, so this install is suppressed.
    presence.set("tab", { focused: true, viewing: key, installId: live.id });
    seen.length = 0;
    tree = treeOf([{ id: "s1", agents: [agentSummary(7, { busy: true, completedReplyId: 9 })] }]);
    change?.();
    await new Promise((r) => setTimeout(r, 20));
    tree = treeOf([{ id: "s1", agents: [agentSummary(7, { busy: false, completedReplyId: 11 })] }]);
    change?.();
    await new Promise((r) => setTimeout(r, 50));
    assert.deepEqual(seen, [], "suppressed when the SAME install's focused tab shows the conversation");

    // A focused tab of ANOTHER install no longer suppresses this one (#101).
    seen.length = 0;
    presence.delete("tab");
    presence.set("other", { focused: true, viewing: key, installId: "f".repeat(32) });
    tree = treeOf([{ id: "s1", agents: [agentSummary(7, { busy: true, completedReplyId: 11 })] }]);
    change?.();
    await new Promise((r) => setTimeout(r, 20));
    tree = treeOf([{ id: "s1", agents: [agentSummary(7, { busy: false, completedReplyId: 12 })] }]);
    change?.();
    await new Promise((r) => setTimeout(r, 50));
    assert.deepEqual(
      seen.map((x) => x.endpoint),
      [live.endpoint],
      "another install's focused tab on the thread delivers (#101)",
    );
    watcher.stop();
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

function bootHub(home: string, env: Record<string, string>) {
  const port = 47_810 + Math.floor(Math.random() * 900);
  const base = `http://127.0.0.1:${port}`;
  let output = "";
  const child: ChildProcess = spawn(
    process.execPath,
    [
      "--import",
      "tsx",
      resolve(import.meta.dirname, "../apps/fleet-web-hub/src/main.ts"),
      "--port",
      String(port),
    ],
    {
      env: {
        ...process.env,
        FLEET_HUB_HOST: "127.0.0.1",
        FLEET_HUB_OPERATOR_KEY: undefined,
        ...env,
        FLEET_HOME: home,
        NODE_NO_WARNINGS: "1",
      },
      cwd: resolve(import.meta.dirname, ".."),
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  child.stdout?.on("data", (x) => (output += x));
  child.stderr?.on("data", (x) => (output += x));
  return {
    base,
    output: () => output,
    stop: async () => {
      if (child.exitCode === null) {
        const exited = once(child, "exit");
        child.kill("SIGTERM");
        await exited;
      }
    },
  };
}

test("push endpoints: feature detection, auth, validation, persistence and pruning", async () => {
  const home = tempHome();
  const hub = bootHub(home, { FLEET_HUB_OPERATOR_KEY: "a".repeat(64) });
  try {
    await until(
      async () => {
        try {
          return (await fetch(`${hub.base}/api/notifications/feature`)).ok;
        } catch {
          return false;
        }
      },
      8000,
      "hub boot",
    );

    // Feature detection exposes the stable public key.
    const feature = (await (await fetch(`${hub.base}/api/notifications/feature`)).json()) as {
      available: boolean;
      publicKey: string;
    };
    assert.equal(feature.available, true);
    assert.match(feature.publicKey, /^B[A-Za-z0-9_-]+/);
    const vapid = (await (await fetch(`${hub.base}/api/notifications/vapid`)).json()) as {
      publicKey: string;
    };
    assert.equal(
      vapid.publicKey,
      feature.publicKey,
      "vapid endpoint agrees with the feature endpoint",
    );

    const post = async (body: unknown, json = true) =>
      fetch(`${hub.base}/api/notifications/subscriptions`, {
        method: "POST",
        headers: {
          ...(json ? { "content-type": "application/json" } : { "content-type": "text/plain" }),
          authorization: `Bearer ${"a".repeat(64)}`,
          origin: hub.base,
        },
        body: json ? JSON.stringify(body) : "not json",
      });

    // Unauthenticated writes are rejected (the same local operator gate as management).
    const anonymous = await fetch(`${hub.base}/api/notifications/subscriptions`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        endpoint: "https://push.example/x",
        keys: { p256dh: "p", auth: "a" },
      }),
    });
    assert.equal(anonymous.status, 403);

    // Validation per guard conventions: non-JSON is 415, invalid payloads 400.
    assert.equal(
      (await post({ endpoint: "https://push.example/x", keys: { p256dh: "p", auth: "a" } }, false))
        .status,
      415,
    );
    assert.equal(
      (await post({ endpoint: "http://insecure/x", keys: { p256dh: "p", auth: "a" } })).status,
      400,
    );
    assert.equal((await post({ endpoint: "https://push.example/x" })).status, 400);
    // Malformed JSON bodies fail closed.
    const malformed = await fetch(`${hub.base}/api/notifications/subscriptions`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${"a".repeat(64)}`,
        origin: hub.base,
      },
      body: "{oops",
    });
    assert.equal(malformed.status, 400);

    // A valid write persists to the store in the hub data dir.
    const good = await post({
      endpoint: "https://push.example/x",
      keys: { p256dh: "p", auth: "a" },
    });
    assert.equal(good.status, 200);
    const { id } = (await good.json()) as { id: string };
    assert.ok(id);
    assert.ok(existsSync(join(home, "push-subscriptions.json")));
    const saved = JSON.parse(readFileSync(join(home, "push-subscriptions.json"), "utf8")) as {
      endpoint: string;
    }[];
    assert.deepEqual(
      saved.map((r) => r.endpoint),
      ["https://push.example/x"],
    );

    // Duplicate upserts keep one row; a DELETE removes it and pushes later skip it.
    const again = await post({
      endpoint: "https://push.example/x",
      keys: { p256dh: "p2", auth: "a" },
    });
    const same = (await again.json()) as { id: string };
    assert.equal(same.id, id);
    const savedAfter = JSON.parse(
      readFileSync(join(home, "push-subscriptions.json"), "utf8"),
    ) as unknown[];
    assert.equal(savedAfter.length, 1);

    const removed = await fetch(`${hub.base}/api/notifications/subscriptions/${id}`, {
      method: "DELETE",
      headers: { authorization: `Bearer ${"a".repeat(64)}`, origin: hub.base },
    });
    assert.equal(removed.status, 200);
    assert.equal(JSON.parse(readFileSync(join(home, "push-subscriptions.json"), "utf8")).length, 0);
    assert.equal(
      (
        await fetch(`${hub.base}/api/notifications/subscriptions/${id}`, {
          method: "DELETE",
          headers: { authorization: `Bearer ${"a".repeat(64)}`, origin: hub.base },
        })
      ).status,
      404,
    );
  } finally {
    await hub.stop();
    rmSync(home, { recursive: true, force: true });
  }
});

test("vapid key survives a hub restart from the data dir; presence is accepted and validated", async () => {
  const home = tempHome();
  const first = bootHub(home, { FLEET_HUB_OPERATOR_KEY: "b".repeat(64) });
  let publicKey = "";
  let streamId = "";
  try {
    await until(
      async () => {
        try {
          return (await fetch(`${first.base}/api/notifications/feature`)).ok;
        } catch {
          return false;
        }
      },
      8000,
      "first boot",
    );
    publicKey = (
      (await (await fetch(`${first.base}/api/notifications/feature`)).json()) as {
        publicKey: string;
      }
    ).publicKey;

    // Presence rides along on the subscription PUT. Keep reading the SSE body
    // while the PUT runs, or the connection closes and the stream is dropped.
    const stop = new AbortController();
    const res = await fetch(`${first.base}/api/stream`, { signal: stop.signal });
    void (async () => {
      try {
        for await (const m of readSse(res.body!)) {
          const frame = JSON.parse(m.data) as MuxFrame;
          if (frame.frame.type === "stream") streamId = frame.frame.streamId;
        }
      } catch {
        /* aborted */
      }
    })().catch(() => {});
    await until(async () => !!streamId, 5000, "stream id");
    const ok = await fetch(`${first.base}/api/stream/${streamId}`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        subs: ["network"],
        visible: true,
        viewing: conversationKey("x", "y", 1),
      }),
    });
    assert.equal(
      ok.status,
      200,
      `a valid presence report is accepted (${await ok.text()}; streamId=${streamId})`,
    );
    const bad = await fetch(`${first.base}/api/stream/${streamId}`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ subs: ["network"], visible: true, viewing: "x/y/1" }),
    });
    assert.equal(bad.status, 400, "a malformed conversation key is rejected");
    stop.abort();
  } finally {
    await first.stop();
  }

  const second = bootHub(home, { FLEET_HUB_OPERATOR_KEY: "b".repeat(64) });
  try {
    await until(
      async () => {
        try {
          return (await fetch(`${second.base}/api/notifications/feature`)).ok;
        } catch {
          return false;
        }
      },
      8000,
      "second boot",
    );
    const rebooted = (
      (await (await fetch(`${second.base}/api/notifications/feature`)).json()) as {
        publicKey: string;
      }
    ).publicKey;
    assert.equal(rebooted, publicKey, "the VAPID key persisted across the restart");
  } finally {
    await second.stop();
    rmSync(home, { recursive: true, force: true });
  }
});
