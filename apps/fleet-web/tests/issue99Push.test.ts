// #99/#101 — Focus-based push suppression with presence heartbeats, per-thread
// subscription modes and the auto-subscribe rule. Hub side. Non-browser per
// the job policy: pure unit tests plus one spawned-hub integration test for
// the new endpoints (same pattern as tests/issue95Push.test.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { until } from "../../fleet-backend/tests/helpers.js";
import {
  PRESENCE_TTL_MS,
  PresenceMap,
  shouldDeliver,
} from "../apps/fleet-web-hub/src/push-presence.js";
import { readPresence } from "../apps/fleet-web-hub/src/mux.js";
import { conversationKey } from "../apps/fleet-web-hub/src/push-detect.js";
import {
  autoSubscribeThread,
  shouldDeliverTo,
  SubscriptionStore,
  type PushSubscriptionRecord,
} from "../apps/fleet-web-hub/src/push-subscriptions.js";
import { PushWatcher } from "../apps/fleet-web-hub/src/push-watcher.js";
import type { DeviceMonitor } from "../apps/fleet-web-hub/src/monitor.js";

const tempHome = () => mkdtempSync(join(tmpdir(), "fleet-push99-"));

const baseRecord = (patch: Partial<PushSubscriptionRecord> = {}): PushSubscriptionRecord => ({
  id: "id",
  endpoint: "https://push.example/x",
  keys: { p256dh: "p", auth: "a" },
  mode: "all",
  threads: [],
  muted: [],
  autoSubscribe: true,
  createdAt: 1,
  updatedAt: 1,
  ...patch,
});

// ---------------------------------------------------------------- presence

test("presence: per-install suppression matrix, anonymous fail-open and expiry constants (#101, TTL revised by #103)", () => {
  assert.equal(PRESENCE_TTL_MS, 25_000, "presence TTL is hard-coded at 25 s (#103)");
  const key = conversationKey("box", "s1", 7);
  const phone = "a".repeat(32);
  const desktop = "b".repeat(32);
  const fresh = (installId: string, focused: boolean, viewing?: string) => ({
    installId,
    focused,
    ...(viewing ? { viewing } : {}),
  });

  // The flagship case: the phone is backgrounded (its own presence is stale,
  // so expired) while a DESKTOP window on another install is fresh and
  // focused on K — the phone still gets the push.
  assert.equal(
    shouldDeliver([fresh(desktop, true, key)], key, phone),
    true,
    "another install's focused tab on the thread no longer mutes this install",
  );
  // Suppression only from the SAME install, focused, viewing this key.
  assert.equal(
    shouldDeliver([fresh(phone, true, key)], key, phone),
    false,
    "the install's own focused tab on the thread suppresses",
  );
  assert.equal(
    shouldDeliver([fresh(phone, true, conversationKey("box", "s1", 8))], key, phone),
    true,
    "the same install focused on ANOTHER conversation delivers",
  );
  assert.equal(
    shouldDeliver([fresh(phone, false, key)], key, phone),
    true,
    "unfocused tab never suppresses",
  );
  assert.equal(shouldDeliver([], key, phone), true, "no tabs delivers");

  // Anonymous/legacy presence (no installId) never suppresses anything.
  assert.equal(
    shouldDeliver([{ focused: true, viewing: key }], key, phone),
    true,
    "a legacy tab without installId never suppresses",
  );
  assert.equal(
    shouldDeliver([fresh(phone, true, key)], key, undefined),
    true,
    "delivery with no installId fails open",
  );
  // Expired entries are filtered by PresenceMap.list before shouldDeliver.
  const map = new PresenceMap();
  let now = 5_000;
  map.set("a", { focused: true, viewing: key, installId: phone }, now);
  map.set("b", { focused: true, viewing: key, installId: desktop }, now + 10_000);
  assert.equal(map.list(now).length, 2);
  assert.ok(map.list(now)[0].lastSeen === now, "set stamps the hub clock");
  assert.equal(
    shouldDeliver(map.list(now + PRESENCE_TTL_MS), key, phone),
    false,
    "the TTL boundary is inclusive",
  );
  assert.equal(
    shouldDeliver(map.list(now + PRESENCE_TTL_MS + 1), key, phone),
    true,
    "past the TTL the phone's presence expires and delivery fails open",
  );
  assert.equal(
    shouldDeliver(map.list(now + PRESENCE_TTL_MS + 1), key, desktop),
    false,
    "the desktop's fresher presence still suppresses its own install",
  );
  assert.deepEqual(
    map.list(now + PRESENCE_TTL_MS + 10_001),
    [],
    "past 25 s without a heartbeat every presence expires (fails open)",
  );
});

test("presence: readPresence maps focus (with legacy visible), accepts installId and validates", () => {
  assert.deepEqual(readPresence({}), { focused: false });
  assert.deepEqual(readPresence({ focused: true }), { focused: true });
  assert.deepEqual(
    readPresence({ focused: true, viewing: conversationKey("d", "s", 1) }),
    { focused: true, viewing: conversationKey("d", "s", 1) },
  );
  // Legacy clients (#95) sent `visible`; it maps onto focused (anonymous,
  // never suppressing) for suppression. It can be dropped once every
  // installed PWA build has refreshed past this change.
  assert.deepEqual(readPresence({ visible: true }), { focused: true });
  assert.deepEqual(readPresence({ visible: false }), { focused: false });
  // A explicit focused field wins over a legacy visible one.
  assert.deepEqual(readPresence({ visible: true, focused: false }), { focused: false });
  // #101: an installId must be exactly 32 lowercase hex characters.
  const installId = "c".repeat(32);
  assert.deepEqual(readPresence({ focused: true, installId }), {
    focused: true,
    installId,
  });
  assert.deepEqual(readPresence({ focused: true, installId, viewing: conversationKey("d", "s", 1) }), {
    focused: true,
    installId,
    viewing: conversationKey("d", "s", 1),
  });
  assert.deepEqual(readPresence({ focused: true, installId: null }), { focused: true }, "a null installId is anonymous");
  for (const bad of [
    "short",
    "C".repeat(32), // uppercase rejected
    "g".repeat(32), // not hex
    "d".repeat(31),
    123,
  ])
    assert.throws(
      () => readPresence({ focused: true, installId: bad }),
      /installId must be 32 lowercase hex/,
    );
  assert.throws(() => readPresence({ focused: "yes" }), /focused must be a boolean/);
  assert.throws(() => readPresence({ visible: "yes" }));
  assert.throws(
    () => readPresence({ focused: true, viewing: "d/s/1" }),
    /viewing must be a conversation key/,
  );
});

// ---------------------------------------------------------------- subscription schema

test("subscription store: migration defaults legacy records to mode 'all', empty sets, ON toggle", () => {
  const home = tempHome();
  try {
    const file = join(home, "push-subscriptions.json");
    writeFileSync(
      file,
      JSON.stringify([
        {
          endpoint: "https://push.example/legacy",
          keys: { p256dh: "p", auth: "a" },
          deviceId: "dev-1",
          createdAt: 10,
          updatedAt: 10,
        },
        {
          endpoint: "https://push.example/new",
          keys: { p256dh: "p", auth: "a" },
          mode: "selected",
          threads: [conversationKey("d", "s", 1)],
          muted: [conversationKey("d", "s", 2)],
          autoSubscribe: false,
        },
      ]),
    );
    const store = new SubscriptionStore(file);
    const legacy = store.list().find((r) => r.endpoint.endsWith("legacy"))!;
    assert.equal(legacy.mode, "all", "legacy records default to mode 'all'");
    assert.deepEqual(legacy.threads, []);
    assert.deepEqual(legacy.muted, []);
    assert.equal(legacy.autoSubscribe, true, "the toggle defaults ON");
    assert.equal(legacy.deviceId, "dev-1", "unrelated fields survive migration");
    const migrated = store.list().find((r) => r.endpoint.endsWith("new"))!;
    assert.deepEqual(migrated, {
      id: migrated.id,
      endpoint: "https://push.example/new",
      keys: { p256dh: "p", auth: "a" },
      mode: "selected",
      threads: [conversationKey("d", "s", 1)],
      muted: [conversationKey("d", "s", 2)],
      autoSubscribe: false,
      createdAt: 0,
      updatedAt: 0,
    });
    // Unknown mode values fall back to "all"; malformed thread keys are dropped.
    writeFileSync(
      file,
      JSON.stringify([
        {
          endpoint: "https://push.example/bad",
          keys: { p256dh: "p", auth: "a" },
          mode: "everything",
          threads: ["not-a-key"],
          muted: "nope",
        },
      ]),
    );
    const tolerant = new SubscriptionStore(file);
    const bad = tolerant.list()[0];
    assert.equal(bad.mode, "all");
    assert.deepEqual(bad.threads, [], "malformed thread keys are dropped");
    assert.deepEqual(bad.muted, []);
    assert.equal(bad.autoSubscribe, true);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("subscription store: per-thread actions produce the exact record transitions", () => {
  const key = conversationKey("d", "s", 1);
  const other = conversationKey("d", "s", 2);
  let now = 100;
  const clock = () => now;
  const home = tempHome();
  try {
    const store = new SubscriptionStore(join(home, "push.json"), clock);
    const record = store.upsert({ endpoint: "https://push.example/x", keys: { p256dh: "p", auth: "a" } });
    assert.deepEqual(store.get(record.id)?.threads, []);

    // Subscribe: mode 'selected' + thread added.
    now = 200;
    let next = store.setMode(record.id, "selected");
    assert.equal(next?.mode, "selected");
    now = 300;
    next = store.applyThreadAction(record.id, key, "subscribe");
    assert.deepEqual(next?.threads, [key]);
    assert.deepEqual(next?.muted, []);
    assert.equal(next?.updatedAt, 300, "mutations bump updatedAt");

    // Mute: removed from threads, added to muted.
    now = 400;
    next = store.applyThreadAction(record.id, key, "mute");
    assert.deepEqual(next?.threads, [], "mute removes the thread from 'threads'");
    assert.deepEqual(next?.muted, [key]);

    // Unsubscribe (from subscribed, after re-subscribing).
    now = 500;
    store.applyThreadAction(record.id, key, "unmute");
    store.applyThreadAction(record.id, key, "subscribe");
    next = store.applyThreadAction(record.id, other, "mute");
    now = 600;
    next = store.applyThreadAction(record.id, key, "unsubscribe");
    assert.deepEqual(next?.threads, [], "unsubscribe removes the thread");
    assert.deepEqual(next?.muted, [other], "unrelated muted threads are untouched");

    // Unknown subscription ids are a no-op returning undefined.
    assert.equal(store.setMode("nope", "selected"), undefined);
    assert.equal(store.applyThreadAction("nope", key, "mute"), undefined);
    assert.equal(store.setAutoSubscribe("nope", false), undefined);

    // Persistence round-trips the new fields.
    const again = new SubscriptionStore(join(home, "push.json"), clock);
    const persisted = again.get(record.id)!;
    assert.deepEqual(persisted.muted, [other]);
    assert.equal(persisted.autoSubscribe, true);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------- delivery matrix

test("delivery matrix: shouldDeliverTo over mode/threads/muted (muted always wins)", () => {
  const key = conversationKey("d", "s", 1);
  assert.equal(
    shouldDeliverTo(baseRecord(), key),
    true,
    "legacy default (all, empty sets) delivers exactly like today",
  );
  assert.equal(
    shouldDeliverTo(baseRecord({ muted: [key] }), key),
    false,
    "mode all + muted → not delivered",
  );
  assert.equal(
    shouldDeliverTo(baseRecord({ muted: [conversationKey("d", "s", 2)] }), key),
    true,
    "mode all + different muted thread → delivered",
  );
  assert.equal(
    shouldDeliverTo(baseRecord({ mode: "selected", threads: [key] }), key),
    true,
    "mode selected + subscribed → delivered",
  );
  assert.equal(
    shouldDeliverTo(baseRecord({ mode: "selected", threads: [conversationKey("d", "s", 2)] }), key),
    false,
    "mode selected without the thread → not delivered",
  );
  assert.equal(
    shouldDeliverTo(baseRecord({ mode: "selected", threads: [key], muted: [key] }), key),
    false,
    "operator decision: muted always wins, even when also in threads",
  );
  assert.equal(
    shouldDeliverTo(baseRecord({ mode: "selected", threads: [] }), key),
    false,
    "mode selected with an empty thread list delivers nothing",
  );
  assert.equal(
    shouldDeliverTo(baseRecord({ mode: "all" }), key),
    true,
    "legacy default (mode all, empty sets) delivers exactly like today",
  );
});

// ---------------------------------------------------------------- auto-subscribe

test("auto-subscribe rule: ON switches to selected and adds the thread; muted skipped; OFF inert", () => {
  const key = conversationKey("d", "s", 1);
  // ON, mode all: switches to selected and adds.
  let next = autoSubscribeThread(baseRecord(), key);
  assert.equal(next.mode, "selected");
  assert.deepEqual(next.threads, [key]);
  assert.equal(next.autoSubscribe, true, "the toggle itself is unchanged");
  // ON, already selected and already in threads: no duplicate.
  next = autoSubscribeThread(
    baseRecord({ mode: "selected", threads: [key] }),
    key,
  );
  assert.deepEqual(next.threads, [key]);
  // ON, muted thread: nothing happens, never re-added.
  next = autoSubscribeThread(baseRecord({ muted: [key] }), key);
  assert.equal(next.mode, "all", "a muted thread does not flip the mode");
  assert.deepEqual(next.threads, []);
  next = autoSubscribeThread(
    baseRecord({ mode: "selected", threads: [], muted: [key] }),
    key,
  );
  assert.deepEqual(next.threads, [], "muted wins over threads, even in selected mode");
  // ON, in both lists already: still no delivery change and no re-add churn.
  next = autoSubscribeThread(
    baseRecord({ mode: "selected", threads: [key], muted: [key] }),
    key,
  );
  assert.deepEqual(next.threads, [key]);
  assert.deepEqual(next.muted, [key]);
  // OFF: nothing changes.
  next = autoSubscribeThread(baseRecord({ autoSubscribe: false }), key);
  assert.equal(next.mode, "all");
  assert.deepEqual(next.threads, []);
  next = autoSubscribeThread(
    baseRecord({ autoSubscribe: false, mode: "selected", threads: [] }),
    key,
  );
  assert.deepEqual(next.threads, [], "OFF auto-subscribe never adds threads");
});

// ---------------------------------------------------------------- watcher matrix

test("watcher delivery honors the per-install matrix end to end", async () => {
  const home = tempHome();
  try {
    const store = new SubscriptionStore(join(home, "push-subscriptions.json"));
    const all = store.upsert({ endpoint: "https://push.example/all", keys: { p256dh: "p", auth: "a" } });
    store.setMode(all.id, "selected");
    const muted = store.upsert({ endpoint: "https://push.example/muted", keys: { p256dh: "p", auth: "a" } });
    store.setMode(muted.id, "selected");
    store.applyThreadAction(muted.id, conversationKey("box", "s1", 7), "mute");
    const selected = store.upsert({ endpoint: "https://push.example/selected", keys: { p256dh: "p", auth: "a" } });
    store.setMode(selected.id, "selected");
    store.applyThreadAction(selected.id, conversationKey("box", "s1", 7), "subscribe");
    const otherKey = conversationKey("box", "s1", 8);
    const presence = new PresenceMap();
    presence.set("tab", { focused: false });
    let tree = {
      uid: "u",
      name: "dev",
      at: 0,
      sessions: [
        {
          id: "s1",
          agents: [
            { id: 7, name: "a7", named: false, kind: "root" as const, busy: true, background: 0 },
            { id: 8, name: "a8", named: false, kind: "root" as const, busy: true, background: 0 },
          ],
        },
      ],
    };
    let change: (() => void) | undefined;
    const monitor = {
      onChange: (fn: () => void) => {
        change = fn;
        return () => (change = undefined);
      },
      state: (id: string) => ({ status: "online", tree: id === "box" ? tree : undefined }),
    } as unknown as DeviceMonitor;
    const seen: string[] = [];
    const watcher = new PushWatcher({
      registry: { list: () => [{ id: "box" }] } as never,
      monitor,
      presences: () => presence.list(),
      store,
      keys: { publicKey: "k", privateKey: "s" },
      inputIntervalMs: 10_000,
      deliver: async (subscription) => void seen.push(subscription.endpoint),
    });
    watcher.start();
    change?.(); // baseline
    await new Promise((r) => setTimeout(r, 20));
    // Agent 7 finishes while agent 8 stays busy: one event for key.
    tree = {
      ...tree,
      sessions: [
        {
          id: "s1",
          agents: [
            { id: 7, name: "a7", named: false, kind: "root" as const, busy: false, background: 0, completedReplyId: 9 },
            { id: 8, name: "a8", named: false, kind: "root" as const, busy: true, background: 0 },
          ],
        },
      ],
    };
    change?.();
    await new Promise((r) => setTimeout(r, 60));
    assert.deepEqual(
      seen.sort(),
      ["https://push.example/selected"],
      "only the selected-and-subscribed install gets the muted/threaded event",
    );
    // Now agent 8 finishes: the muted install stays silent; mode-all… wait,
    // all-mode was switched to selected, so also silent.
    seen.length = 0;
    tree = {
      ...tree,
      sessions: [
        {
          id: "s1",
          agents: [
            { id: 7, name: "a7", named: false, kind: "root" as const, busy: false, background: 0, completedReplyId: 9 },
            { id: 8, name: "a8", named: false, kind: "root" as const, busy: false, background: 0, completedReplyId: 11 },
          ],
        },
      ],
    };
    change?.();
    await new Promise((r) => setTimeout(r, 60));
    assert.deepEqual(
      seen.sort(),
      [],
      "nobody is subscribed to the second conversation yet; the muted install has an empty thread list",
    );
    // Auto-subscribe the other conversation for every install via the ON
    // toggle; the muted thread itself stays muted.
    store.applyAutoSubscribe(all.id, otherKey);
    store.applyAutoSubscribe(muted.id, otherKey);
    store.applyAutoSubscribe(selected.id, otherKey);
    seen.length = 0;
    const agent7 = tree.sessions[0].agents[0];
    // Both go busy first, then agent 8 completes: a busy→idle transition on a
    // new reply id is what pushes.
    tree = {
      ...tree,
      sessions: [
        {
          id: "s1",
          agents: [
            { ...agent7, busy: true, completedReplyId: 9 },
            { id: 8, name: "a8", named: false, kind: "root" as const, busy: true, background: 0, completedReplyId: 12 },
          ],
        },
      ],
    };
    change?.();
    await new Promise((r) => setTimeout(r, 20));
    assert.deepEqual(seen, [], "busy transitions never push");
    tree = {
      ...tree,
      sessions: [
        {
          id: "s1",
          agents: [
            { ...agent7, busy: true, completedReplyId: 9 },
            { id: 8, name: "a8", named: false, kind: "root" as const, busy: false, background: 0, completedReplyId: 13 },
          ],
        },
      ],
    };
    change?.();
    await new Promise((r) => setTimeout(r, 60));
    assert.deepEqual(
      seen.sort(),
      [
        "https://push.example/all", // auto-subscribed via the ON toggle
        "https://push.example/muted", // otherKey was never muted, so auto-subscribe added it
        "https://push.example/selected", // explicitly subscribed
      ],
      "auto-subscribe selected all three installs for the other conversation",
    );
    // And the original muted thread stays muted: re-run a fresh event on it.
    seen.length = 0;
    tree = {
      ...tree,
      sessions: [
        {
          id: "s1",
          agents: [
            { id: 7, name: "a7", named: false, kind: "root" as const, busy: false, background: 0, completedReplyId: 20 },
            { id: 8, name: "a8", named: false, kind: "root" as const, busy: false, background: 0, completedReplyId: 13 },
          ],
        },
      ],
    };
    change?.();
    await new Promise((r) => setTimeout(r, 60));
    assert.deepEqual(
      seen.sort(),
      ["https://push.example/selected"],
      "the muted install never gets the muted thread, even though the mode is 'selected' with it auto-added nowhere",
    );
    watcher.stop();
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("watcher: suppression is per install — one install's focused tab never blocks another (#101)", async () => {
  const home = tempHome();
  try {
    const store = new SubscriptionStore(join(home, "push-subscriptions.json"));
    const phone = store.upsert({ endpoint: "https://push.example/phone", keys: { p256dh: "p", auth: "a" } });
    const desktop = store.upsert({ endpoint: "https://push.example/desktop", keys: { p256dh: "p", auth: "a" } });
    const key = conversationKey("box", "s1", 7);
    // The desktop install has a fresh focused tab on the thread; the phone
    // install has none (it is backgrounded — its tab disconnected).
    const presence = new PresenceMap();
    presence.set("desktop-tab", { focused: true, viewing: key, installId: desktop.id });
    let tree = {
      uid: "u",
      name: "dev",
      at: 0,
      sessions: [
        { id: "s1", agents: [{ id: 7, name: "a7", named: false, kind: "root" as const, busy: true, background: 0 }] },
      ],
    };
    let change: (() => void) | undefined;
    const monitor = {
      onChange: (fn: () => void) => {
        change = fn;
        return () => (change = undefined);
      },
      state: (id: string) => ({ status: "online", tree: id === "box" ? tree : undefined }),
    } as unknown as DeviceMonitor;
    const seen: string[] = [];
    const watcher = new PushWatcher({
      registry: { list: () => [{ id: "box" }] } as never,
      monitor,
      presences: () => presence.list(),
      store,
      keys: { publicKey: "k", privateKey: "s" },
      inputIntervalMs: 10_000,
      deliver: async (subscription) => void seen.push(subscription.endpoint),
    });
    watcher.start();
    change?.(); // baseline
    await new Promise((r) => setTimeout(r, 20));
    tree = {
      ...tree,
      sessions: [
        { id: "s1", agents: [{ id: 7, name: "a7", named: false, kind: "root" as const, busy: false, background: 0, completedReplyId: 9 }] },
      ],
    };
    change?.();
    await new Promise((r) => setTimeout(r, 60));
    assert.deepEqual(
      seen.sort(),
      ["https://push.example/phone"],
      "the desktop's focused tab suppresses only the desktop install; the phone still gets the push in the same emit",
    );

    // Now the desktop's tab is gone and the phone's own tab reports fresh
    // focused presence on the thread: the phone is suppressed while the
    // desktop is delivered — per install, not global.
    seen.length = 0;
    presence.delete("desktop-tab");
    presence.set("phone-tab", { focused: true, viewing: key, installId: phone.id });
    tree = {
      ...tree,
      sessions: [
        { id: "s1", agents: [{ id: 7, name: "a7", named: false, kind: "root" as const, busy: true, background: 0, completedReplyId: 9 }] },
      ],
    };
    change?.();
    await new Promise((r) => setTimeout(r, 20));
    tree = {
      ...tree,
      sessions: [
        { id: "s1", agents: [{ id: 7, name: "a7", named: false, kind: "root" as const, busy: false, background: 0, completedReplyId: 10 }] },
      ],
    };
    change?.();
    await new Promise((r) => setTimeout(r, 60));
    assert.deepEqual(
      seen.sort(),
      ["https://push.example/desktop"],
      "the phone's own focused tab suppresses only the phone install",
    );

    // A legacy tab (no installId), even focused on the thread, suppresses
    // nothing: both installs are delivered once no identified tab of their
    // own remains.
    seen.length = 0;
    presence.delete("phone-tab");
    presence.set("legacy-tab", { focused: true, viewing: key });
    tree = {
      ...tree,
      sessions: [
        { id: "s1", agents: [{ id: 7, name: "a7", named: false, kind: "root" as const, busy: true, background: 0, completedReplyId: 10 }] },
      ],
    };
    change?.();
    await new Promise((r) => setTimeout(r, 20));
    tree = {
      ...tree,
      sessions: [
        { id: "s1", agents: [{ id: 7, name: "a7", named: false, kind: "root" as const, busy: false, background: 0, completedReplyId: 11 }] },
      ],
    };
    change?.();
    await new Promise((r) => setTimeout(r, 60));
    assert.deepEqual(
      seen.sort(),
      ["https://push.example/desktop", "https://push.example/phone"],
      "anonymous focused presence never suppresses any install",
    );
    watcher.stop();
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------- hub endpoints

function bootHub(home: string, env: Record<string, string>) {
  const port = 47_910 + Math.floor(Math.random() * 900);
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

test("hub: per-thread push endpoints, heartbeat and presence validation", async () => {
  const home = tempHome();
  const hub = bootHub(home, {});
  let reader: AbortController | undefined;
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
      "boot",
    );
    // Subscribe with the scoped registration token (remote path).
    const token = ((await (await fetch(`${hub.base}/api/notifications/register-token`)).json()) as { token: string }).token;
    const auth = { authorization: `Bearer ${token}`, "content-type": "application/json" };
    const created = await fetch(`${hub.base}/api/notifications/subscriptions`, {
      method: "POST",
      headers: auth,
      body: JSON.stringify({ endpoint: "https://push.example/phone", keys: { p256dh: "p", auth: "a" } }),
    });
    assert.equal(created.status, 200);
    const { id } = (await created.json()) as { id: string };

    // State: the fresh record with defaults.
    const state = await fetch(`${hub.base}/api/notifications/subscriptions/${id}/state`, { headers: auth });
    assert.equal(state.status, 200);
    const stateRecord = (await state.json()) as Record<string, unknown>;
    assert.deepEqual(stateRecord, {
      id,
      mode: "all",
      threads: [],
      muted: [],
      autoSubscribe: true,
      createdAt: stateRecord.createdAt,
      updatedAt: stateRecord.updatedAt,
    });
    assert.equal(typeof stateRecord.createdAt, "number");

    // Mode + toggle.
    let res = await fetch(`${hub.base}/api/notifications/subscriptions/${id}/mode`, {
      method: "PUT",
      headers: auth,
      body: JSON.stringify({ mode: "selected" }),
    });
    assert.equal(((await res.json()) as { mode: string }).mode, "selected");
    res = await fetch(`${hub.base}/api/notifications/subscriptions/${id}/auto-subscribe`, {
      method: "PUT",
      headers: auth,
      body: JSON.stringify({ enabled: false }),
    });
    assert.equal(((await res.json()) as { autoSubscribe: boolean }).autoSubscribe, false);
    res = await fetch(`${hub.base}/api/notifications/subscriptions/${id}/auto-subscribe`, {
      method: "PUT",
      headers: auth,
      body: JSON.stringify({ enabled: true }),
    });
    assert.equal(res.status, 200);

    const key = conversationKey("box", "s1", 7);
    // Threads: subscribe then mute (mute removes from threads).
    res = await fetch(`${hub.base}/api/notifications/subscriptions/${id}/threads`, {
      method: "POST",
      headers: auth,
      body: JSON.stringify({ key, action: "subscribe" }),
    });
    let record = (await res.json()) as { mode: string; threads: string[]; muted: string[] };
    assert.deepEqual([record.mode, record.threads, record.muted], ["selected", [key], []]);
    res = await fetch(`${hub.base}/api/notifications/subscriptions/${id}/threads`, {
      method: "POST",
      headers: auth,
      body: JSON.stringify({ key, action: "mute" }),
    });
    record = (await res.json()) as { threads: string[]; muted: string[] };
    assert.deepEqual([record.threads, record.muted], [[], [key]]);

    // Auto-subscribe a muted thread: skipped entirely.
    res = await fetch(`${hub.base}/api/notifications/subscriptions/${id}/auto-subscribe`, {
      method: "POST",
      headers: auth,
      body: JSON.stringify({ key }),
    });
    record = (await res.json()) as { mode: string; threads: string[]; muted: string[] };
    assert.deepEqual([record.mode, record.threads, record.muted], ["selected", [], [key]]);

    // Validation failures.
    assert.equal(
      (
        await fetch(`${hub.base}/api/notifications/subscriptions/${id}/threads`, {
          method: "POST",
          headers: auth,
          body: JSON.stringify({ key: "bad", action: "subscribe" }),
        })
      ).status,
      400,
      "a malformed conversation key is rejected",
    );
    assert.equal(
      (
        await fetch(`${hub.base}/api/notifications/subscriptions/${id}/mode`, {
          method: "PUT",
          headers: auth,
          body: JSON.stringify({ mode: "everything" }),
        })
      ).status,
      400,
    );
    assert.equal(
      (
        await fetch(`${hub.base}/api/notifications/subscriptions/unknown/state`, { headers: auth })
      ).status,
      404,
    );
    assert.equal(
      (
        await fetch(`${hub.base}/api/notifications/subscriptions/${id}/state`, {
          headers: { authorization: `Bearer ${"0".repeat(64)}` },
        })
      ).status,
      403,
      "a wrong token falls through to the loopback-only operator check",
    );

    // Heartbeat endpoint: refreshes presence without touching subscriptions,
    // and validates the report.
    reader = new AbortController();
    const res2 = await fetch(`${hub.base}/api/stream`, { signal: reader.signal });
    let streamId = "";
    void (async () => {
      try {
        const decoder = new TextDecoder();
        let buffer = "";
        for await (const chunk of res2.body!) {
          buffer += decoder.decode(chunk, { stream: true });
          const match = /"streamId":"([^"]+)"/.exec(buffer);
          if (match) streamId = match[1];
        }
      } catch {
        /* aborted */
      }
    })().catch(() => {});
    await until(async () => !!streamId, 5000, "stream id");
    let heartbeatOk = false;
    heartbeatOk = (
      await fetch(`${hub.base}/api/stream/${streamId}/heartbeat`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ focused: true, viewing: key }),
      })
    ).ok;
    assert.ok(heartbeatOk, "the heartbeat is accepted");
    assert.equal(
      (
        await fetch(`${hub.base}/api/stream/${streamId}/heartbeat`, {
          method: "PUT",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ focused: true, viewing: "bad" }),
        })
      ).status,
      400,
      "a malformed heartbeat presence is rejected",
    );
    // #101: an installId must be exactly 32 lowercase hex characters.
    const goodHex = "f".repeat(32);
    assert.ok(
      (
        await fetch(`${hub.base}/api/stream/${streamId}/heartbeat`, {
          method: "PUT",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ focused: true, installId: goodHex }),
        })
      ).ok,
      "a well-formed installId heartbeat is accepted",
    );
    assert.equal(
      (
        await fetch(`${hub.base}/api/stream/${streamId}/heartbeat`, {
          method: "PUT",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ focused: true, installId: "F".repeat(32) }),
        })
      ).status,
      400,
      "an uppercase installId is rejected",
    );
    assert.equal(
      (
        await fetch(`${hub.base}/api/stream/${streamId}/heartbeat`, {
          method: "PUT",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ focused: true, installId: "short" }),
        })
      ).status,
      400,
      "a malformed installId is rejected",
    );
    assert.equal(
      (
        await fetch(`${hub.base}/api/stream/${"unknown"}/heartbeat`, {
          method: "PUT",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ focused: true }),
        })
      ).status,
      404,
      "a heartbeat for a closed stream reconnects the client",
    );
    reader.abort();
  } finally {
    reader?.abort();
    await hub.stop();
    rmSync(home, { recursive: true, force: true });
  }
});
