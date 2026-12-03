// #103 — Hub acceptance, non-browser: the 25 s / 12 s presence pair with
// expiry failing open, the killed-app ghost-suppression bound and the
// single-line per-decision PushWatcher log. Pure unit tests plus the same
// spawned-hub integration pattern as tests/issue99Push.test.ts.
import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { until } from "../../fleet-backend/tests/helpers.js";
import {
  HEARTBEAT_MS,
  PRESENCE_TTL_MS,
  PresenceMap,
  shouldDeliver,
} from "../apps/fleet-web-hub/src/push-presence.js";
import { conversationKey } from "../apps/fleet-web-hub/src/push-detect.js";
import {
  SubscriptionStore,
  type PushSubscriptionRecord,
} from "../apps/fleet-web-hub/src/push-subscriptions.js";
import { PushWatcher } from "../apps/fleet-web-hub/src/push-watcher.js";
import type { DeviceMonitor } from "../apps/fleet-web-hub/src/monitor.js";

const tempHome = () => mkdtempSync(join(tmpdir(), "fleet-push103-"));

// ---------------------------------------------------------------- constants

test("#103: 25 s TTL with a 12 s heartbeat, expiry fails open", () => {
  assert.equal(PRESENCE_TTL_MS, 25_000);
  assert.equal(HEARTBEAT_MS, 12_000);
  const key = conversationKey("box", "s1", 7);
  const phone = "a".repeat(32);
  const map = new PresenceMap();
  let now = 1_000;
  map.set("tab", { focused: true, viewing: key, installId: phone }, now);
  assert.equal(shouldDeliver(map.list(now + PRESENCE_TTL_MS), key, phone), false, "suppression at the inclusive TTL boundary");
  assert.equal(
    shouldDeliver(map.list(now + PRESENCE_TTL_MS + 1), key, phone),
    true,
    "past the TTL delivery fails open",
  );
});

test("#103: killed-app scenario — no heartbeat after the last report expires suppression within the TTL", () => {
  const key = conversationKey("box", "s1", 7);
  const phone = "a".repeat(32);
  const map = new PresenceMap();
  let now = 0;
  map.set("tab", { focused: true, viewing: key, installId: phone }, now);
  // The app is killed: no further reports ever arrive. Suppression survives
  // only while the entry is fresh.
  for (let t = 1; t <= PRESENCE_TTL_MS; t += 1_000)
    assert.equal(shouldDeliver(map.list(now + t), key, phone), false, `still suppressed at +${t} ms`);
  assert.equal(
    shouldDeliver(map.list(now + PRESENCE_TTL_MS + 1), key, phone),
    true,
    "at most one TTL of ghost suppression, then delivery",
  );
});

// ---------------------------------------------------------------- logging

const baseRecord = (patch: Partial<PushSubscriptionRecord> = {}): PushSubscriptionRecord => ({
  id: "a".repeat(32),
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

const keyOf = conversationKey("box", "s1", 7);

function watcher(store: SubscriptionStore, presence: PresenceMap) {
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
  const watcher = new PushWatcher({
    registry: { list: () => [{ id: "box" }] } as never,
    monitor,
    presences: () => presence.list(),
    store,
    keys: { publicKey: "k", privateKey: "s" },
    inputIntervalMs: 10_000,
    deliver: async () => {},
  });
  watcher.start();
  change?.(); // baseline
  return {
    stop: () => watcher.stop(),
    // Flip the agent to busy→idle with a new reply id: exactly one event.
    complete: async () => {
      tree = {
        ...tree,
        sessions: [
          {
            id: "s1",
            agents: [
              { id: 7, name: "a7", named: false, kind: "root" as const, busy: false, background: 0, completedReplyId: 9 },
            ],
          },
        ],
      };
      change?.();
      await new Promise((r) => setTimeout(r, 60));
    },
  };
}

test("#103: PushWatcher.emit logs one line per decision with per-install outcomes", async (t) => {
  const home = tempHome();
  try {
    const store = new SubscriptionStore(join(home, "push.json"));
    const phone = store.upsert({ endpoint: "https://push.example/phone", keys: { p256dh: "p", auth: "a" } });
    // Same id for the deliver matrix: rename via a second store write.
    const presence = new PresenceMap();
    const logs: string[] = [];
    t.mock.method(console, "log", (...args: unknown[]) => logs.push(String(args[0])));

    // delivered: no presence at all.
    let run = watcher(store, presence);
    await run.complete();
    run.stop();
    assert.equal(logs.length, 1, "exactly one log line per decision");
    assert.match(logs[0], /^push turn s1\/7: /, "kind + conversation-key suffix, no device id");
    assert.match(logs[0], /delivered/, "the outcome is recorded");
    assert.doesNotMatch(logs[0], /https:\/\/push\.example/, "no endpoint (secret-free)");

    // suppressed-self: the same install's own fresh focused tab is on the thread.
    // Make the subscription id a known value to assert the tag.
    const id = phone.id;
    logs.length = 0;
    presence.set("tab", { focused: true, viewing: keyOf, installId: id });
    run = watcher(store, presence);
    await run.complete();
    run.stop();
    assert.equal(logs.length, 1);
    assert.match(logs[0], new RegExp(`${id.slice(0, 8)} suppressed-self`));

    // filtered-thread: the per-thread matrix (muted always wins).
    logs.length = 0;
    store.applyThreadAction(id, keyOf, "mute");
    presence.delete("tab");
    run = watcher(store, presence);
    await run.complete();
    run.stop();
    assert.equal(logs.length, 1);
    assert.match(logs[0], new RegExp(`${id.slice(0, 8)} filtered-thread`));

    // One emit with two installs shows both outcomes on the single line.
    logs.length = 0;
    const other = store.upsert({ endpoint: "https://push.example/other", keys: { p256dh: "p", auth: "a" } });
    presence.set("tab2", { focused: true, viewing: keyOf, installId: other.id });
    run = watcher(store, presence);
    await run.complete();
    run.stop();
    assert.equal(logs.length, 1);
    assert.match(logs[0], new RegExp(`${other.id.slice(0, 8)} suppressed-self`));
    assert.match(logs[0], new RegExp(`${id.slice(0, 8)} filtered-thread`));
    assert.equal(logs[0].split("\n").length, 1, "single line, no secrets, no PII beyond the ids");
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------- hub endpoint

function bootHub(home: string) {
  const port = 49_810 + Math.floor(Math.random() * 100);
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

test("#103: the sendBeacon POST /api/stream/:id/presence endpoint stamps presence", async () => {
  const home = tempHome();
  const hub = bootHub(home);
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
    reader = new AbortController();
    const res = await fetch(`${hub.base}/api/stream`, { signal: reader.signal });
    let streamId = "";
    void (async () => {
      try {
        const decoder = new TextDecoder();
        let buffer = "";
        for await (const chunk of res.body!) {
          buffer += decoder.decode(chunk, { stream: true });
          const match = /"streamId":"([^"]+)"/.exec(buffer);
          if (match) streamId = match[1];
        }
      } catch {
        /* aborted */
      }
    })().catch(() => {});
    await until(async () => !!streamId, 5000, "stream id");

    // A beacon report flips presence to not-looking...
    let ok = (
      await fetch(`${hub.base}/api/stream/${streamId}/presence`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ focused: false }),
      })
    ).ok;
    assert.ok(ok, "the beacon endpoint is accepted");
    // ... and validation matches the heartbeat exactly.
    assert.equal(
      (
        await fetch(`${hub.base}/api/stream/${streamId}/presence`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ focused: "yes" }),
        })
      ).status,
      400,
      "a malformed beacon presence is rejected",
    );
    assert.equal(
      (
        await fetch(`${hub.base}/api/stream/unknown/presence`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ focused: false }),
        })
      ).status,
      404,
      "a beacon for a closed stream is a 404 (the tab reconnects)",
    );
    reader.abort();
  } finally {
    reader?.abort();
    await hub.stop();
    rmSync(home, { recursive: true, force: true });
  }
});
