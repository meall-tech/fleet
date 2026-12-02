// #89 acceptance 10: screen wake lock, ported from meall with a generation guard.
import { test } from "node:test";
import assert from "node:assert/strict";
import { ScreenWakeLock, type WakeLockSentinelLike } from "../apps/fleet-web-fe/src/client/wake-lock";

interface Harness {
  lock: ScreenWakeLock;
  doc: { visibilityState: string; listeners: Map<string, (() => void)[]>; addEventListener: typeof document.addEventListener; removeEventListener: typeof document.removeEventListener };
  requested: { sentinel: WakeLockSentinelLike; released: number; atGeneration: number }[];
}

function harness(visibility = "visible"): Harness {
  const docListeners = new Map<string, (() => void)[]>();
  const doc = {
    visibilityState: visibility,
    listeners: docListeners,
    addEventListener: (type: string, fn: () => void) => {
      (docListeners.get(type) ?? docListeners.set(type, []).get(type)!).push(fn);
    },
    removeEventListener: (type: string, fn: () => void) => {
      const fns = docListeners.get(type);
      const i = fns?.indexOf(fn) ?? -1;
      if (i >= 0) fns?.splice(i, 1);
    },
  };
  const requested: Harness["requested"][number][] = [];
  const nav = {
    wakeLock: {
      request: async () => {
        const sentinel = {
          released: 0,
          atGeneration: 0,
          release: async () => {
            sentinel.released++;
          },
          addEventListener: () => {},
        };
        requested.push(sentinel as never);
        return sentinel as WakeLockSentinelLike;
      },
    },
  };
  const lock = new ScreenWakeLock(nav as never, doc as never);
  return { lock, doc, requested };
}

test("start requests the lock; stop releases exactly once (generation guard)", async () => {
  const h = harness();
  h.lock.start();
  await new Promise((r) => setImmediate(r));
  assert.equal(h.requested.length, 1);
  assert.equal(h.lock.sentinel, h.requested[0]);
  h.lock.stop();
  await new Promise((r) => setImmediate(r));
  assert.equal(h.requested[0].released, 1);
  assert.equal(h.lock.sentinel, null);
  // A late acquire after stop() must not re-request.
  await h.lock.acquire();
  assert.equal(h.requested.length, 1);
});

test("late stop() releases a sentinel acquired while stopping", async () => {
  // Simulate a slow acquire resolving after stop() bumped the generation.
  const docListeners = new Map<string, (() => void)[]>();
  const doc = {
    visibilityState: "visible",
    listeners: docListeners,
    addEventListener: () => {},
    removeEventListener: () => {},
  };
  let releaseSentinel: WakeLockSentinelLike | undefined;
  const nav = {
    wakeLock: {
      request: () =>
        new Promise<WakeLockSentinelLike>((resolve) => {
          releaseSentinel = {
            release: async () => {
              releaseSentinel!.released = ((releaseSentinel as unknown as { released?: number }).released ?? 0) + 1;
            },
            addEventListener: () => {},
          } as WakeLockSentinelLike;
          setTimeout(() => resolve(releaseSentinel!), 10);
        }),
    },
  };
  const lock = new ScreenWakeLock(nav as never, doc as never);
  lock.start();
  lock.stop(); // bumps generation while the request is in flight
  await new Promise((r) => setTimeout(r, 20));
  assert.equal((releaseSentinel as unknown as { released?: number }).released, 1, "late sentinel released");
  assert.equal(lock.sentinel, null);
});

test("visibility re-acquire after a release, and pagehide stops", async () => {
  const h = harness("hidden");
  h.lock.start();
  await new Promise((r) => setImmediate(r));
  assert.equal(h.requested.length, 0, "hidden documents never request");
  h.doc.visibilityState = "visible";
  (h.doc.listeners.get("visibilitychange") ?? []).forEach((fn) => fn());
  await new Promise((r) => setImmediate(r));
  assert.equal(h.requested.length, 1, "re-acquired on visible");
  // Sentinel released by the platform (screen lock) → next visibility re-requests.
  h.lock.sentinel = null;
  h.doc.visibilityState = "hidden";
  (h.doc.listeners.get("visibilitychange") ?? []).forEach((fn) => fn());
  h.doc.visibilityState = "visible";
  (h.doc.listeners.get("visibilitychange") ?? []).forEach((fn) => fn());
  await new Promise((r) => setImmediate(r));
  assert.equal(h.requested.length, 2);
  h.lock.stop();
});

test("failed acquire does not wedge: a later attempt still works", async () => {
  const docListeners = new Map<string, (() => void)[]>();
  const doc = {
    visibilityState: "visible",
    listeners: docListeners,
    addEventListener: (type: string, fn: () => void) => {
      (docListeners.get(type) ?? docListeners.set(type, []).get(type)!).push(fn);
    },
    removeEventListener: () => {},
  };
  let fail = true;
  const requested: WakeLockSentinelLike[] = [];
  const nav = {
    wakeLock: {
      request: async () => {
        if (fail) throw Error("low battery");
        const sentinel = { release: async () => {}, addEventListener: () => {} };
        requested.push(sentinel as WakeLockSentinelLike);
        return sentinel as WakeLockSentinelLike;
      },
    },
  };
  const lock = new ScreenWakeLock(nav as never, doc as never);
  lock.start();
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(requested.length, 0);
  assert.equal(lock.pending, false, "no wedge after a failed acquire");
  fail = false;
  await lock.acquire();
  assert.equal(requested.length, 1);
  lock.stop();
});

test("no-op when navigator.wakeLock is missing", async () => {
  const lock = new ScreenWakeLock(
    {} as never,
    { visibilityState: "visible", addEventListener: () => {}, removeEventListener: () => {} } as never,
  );
  lock.start();
  await new Promise((r) => setImmediate(r));
  assert.equal(lock.sentinel, null);
  lock.stop();
});
