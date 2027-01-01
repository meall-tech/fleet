// #99 — FE acceptance, non-browser: focus-based presence reporting,
// heartbeat cadence, resync-on-visible, the per-thread push client helpers
// and the pure bell-modal/settings model. DOM is stubbed like
// tests/pwa-notifications.test.ts; no browsers are launched.
import { test, beforeEach, afterEach, mock } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";

import {
  HubStream,
  HEARTBEAT_MS,
  RESYNC_STALE_MS,
} from "../apps/fleet-web-fe/src/client/stream";
import {
  autoSubscribePushThread,
  currentPushSubscriptionId,
  fetchPushInstallState,
  pushThreadAction,
  setPushAutoSubscribe,
  setPushMode,
} from "../apps/fleet-web-fe/src/pwa/notifications";
import {
  autoSubscribeUi,
  subscriptionModeUi,
  threadPushActions,
  threadPushBadge,
  threadPushState,
} from "../apps/fleet-web-fe/src/pwa/settingsModel";

// ---------------------------------------------------------------- stubs

const globalAny = globalThis as typeof globalThis & {
  EventSource?: unknown;
  fetch?: unknown;
};

let savedEventSource: unknown;
let savedFetch: unknown;
let savedNotification: unknown;
const navigatorDescriptor = Object.getOwnPropertyDescriptor(globalThis, "navigator");

const stubNavigatorGlobal = (value: unknown) =>
  Object.defineProperty(globalThis, "navigator", { configurable: true, value });

beforeEach(() => {
  savedEventSource = globalAny.EventSource;
  savedFetch = globalAny.fetch;
  savedNotification = globalAny.Notification;
});

afterEach(() => {
  if (savedEventSource === undefined) delete globalAny.EventSource;
  else globalAny.EventSource = savedEventSource;
  if (savedFetch === undefined) delete globalAny.fetch;
  else globalAny.fetch = savedFetch;
  if (savedNotification === undefined) delete (globalAny as { Notification?: unknown }).Notification;
  else globalAny.Notification = savedNotification;
  if (navigatorDescriptor)
    Object.defineProperty(globalThis, "navigator", navigatorDescriptor);
  else
    Object.defineProperty(globalThis, "navigator", { configurable: true, value: undefined });
});

class StubEventSource {
  static CONNECTING = 0;
  static OPEN = 1;
  static CLOSED = 2;
  static instances: StubEventSource[] = [];
  readyState = StubEventSource.OPEN;
  onmessage?: (e: { data: string }) => void;
  onerror?: () => void;
  closed = false;
  constructor() {
    StubEventSource.instances.push(this);
  }
  close() {
    this.closed = true;
    this.readyState = StubEventSource.CLOSED;
  }
  receive(frame: unknown) {
    this.onmessage?.({ data: JSON.stringify(frame) });
  }
  fail(closed: boolean) {
    this.readyState = closed ? StubEventSource.CLOSED : StubEventSource.CONNECTING;
    this.onerror?.();
  }
}

type Put = { subs: string[]; focused?: boolean; viewing?: string };
const puts: (Put | undefined)[] = [];
const stubFetch = () => {
  globalAny.fetch = (async (url: unknown, init?: RequestInit) => {
    const path = String(url);
    const match = /\/api\/stream\/[^/]+$/.exec(path);
    if (match && init?.method === "PUT") {
      puts.push(JSON.parse(String(init.body)) as Put);
      return { ok: true, status: 200, text: async () => "" } as unknown as Response;
    }
    return { ok: false, status: 404, text: async () => "" } as unknown as Response;
  }) as typeof fetch;
};

const hello = (source: StubEventSource, streamId = "stream-1") =>
  source.receive({ sub: "hello", frame: { type: "stream", streamId } });

// ---------------------------------------------------------------- presence

test("stream: presence reports focus and the shown conversation; changes PUT at once", async () => {
  StubEventSource.instances = [];
  stubFetch();
  globalAny.EventSource = StubEventSource;
  const stream = new HubStream();
  stream.start();
  const source = StubEventSource.instances[0];
  hello(source);
  await new Promise((r) => setTimeout(r, 5));
  assert.deepEqual(
    puts,
    [],
    "an empty subscription set with no presence change PUTs nothing",
  );

  stream.presence(true, '["d","s",1]');
  await new Promise((r) => setTimeout(r, 5));
  assert.deepEqual(
    puts.at(-1),
    { subs: [], focused: true, viewing: '["d","s",1]' },
    "a changed presence PUTs even with an unchanged subscription set",
  );
  // An unchanged report does not PUT again.
  stream.presence(true, '["d","s",1]');
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(puts.length, 1, "no duplicate PUT for identical presence");
  // Losing focus drops the viewing key and PUTs.
  stream.presence(false);
  await new Promise((r) => setTimeout(r, 5));
  assert.deepEqual(puts.at(-1), { subs: [], focused: false });
  // A focused report without a conversation carries no viewing key.
  stream.presence(true);
  await new Promise((r) => setTimeout(r, 5));
  assert.deepEqual(puts.at(-1), { subs: [], focused: true });
  stream.stop();
});

// ---------------------------------------------------------------- heartbeat

test("stream: a ~12 s heartbeat re-PUTs presence while the page is open", async () => {
  StubEventSource.instances = [];
  puts.length = 0;
  stubFetch();
  globalAny.EventSource = StubEventSource;
  mock.timers.enable({ apis: ["setInterval"] });
  const stream = new HubStream();
  try {
    stream.start();
    const source = StubEventSource.instances[0];
    hello(source);
    assert.equal(HEARTBEAT_MS, 12_000, "the heartbeat constant is 12 s (#103)");
    puts.length = 0;
    await new Promise((r) => setTimeout(r, 0));
    assert.equal(puts.length, 0, "no heartbeat before 12 s");
    mock.timers.tick(HEARTBEAT_MS);
    await new Promise((r) => setTimeout(r, 0));
    assert.ok(puts.length >= 1, "the heartbeat PUT fires at the 15 s cadence");
    assert.deepEqual(puts[0], { subs: [] });
    // stop() tears the timer down.
    stream.stop();
    puts.length = 0;
    mock.timers.tick(HEARTBEAT_MS * 3);
    await new Promise((r) => setTimeout(r, 0));
    assert.equal(puts.length, 0, "no heartbeat after stop()");
  } finally {
    stream.stop();
    mock.timers.reset();
  }
});

// ---------------------------------------------------------------- resync

test("stream: a stale frame on visible recreates the EventSource; a recent frame does not", async () => {
  StubEventSource.instances = [];
  stubFetch();
  globalAny.EventSource = StubEventSource;
  const t0 = Date.now();
  const stream = new HubStream();
  stream.start(); // lastFrameAt = t0
  const first = StubEventSource.instances[0];
  hello(first, "stream-1");
  assert.equal(RESYNC_STALE_MS, 15_000, "the staleness threshold is 15 s");

  // A recent frame: nothing happens.
  stream.noteVisible(t0 + 5_000);
  assert.equal(StubEventSource.instances.length, 1, "a healthy socket is left alone");

  // A stale frame: the source is closed and recreated (fresh stream id, and
  // the subscriptions re-PUT on the next hello).
  // +250 ms margin: hello() stamps lastFrameAt with the real clock, so the
  // exact 15 s boundary can drift by a millisecond under suite load.
  stream.noteVisible(t0 + RESYNC_STALE_MS + 250);
  assert.ok(first.closed, "the stale source was closed");
  assert.equal(StubEventSource.instances.length, 2, "a fresh EventSource was created");
  const second = StubEventSource.instances[1];
  const t1 = Date.now();
  hello(second, "stream-2");
  assert.notEqual(second, first, "a new stream id is minted by the hub");
  // Right after a recreation, the new frame is recent: no further resync.
  stream.noteVisible(t1 + 1_000);
  assert.equal(StubEventSource.instances.length, 2);
  // Frames refresh the recency clock, keeping the socket alive.
  second.receive({ sub: "d/device", frame: { type: "network", devices: [] } });
  const t2 = Date.now();
  stream.noteVisible(t2 + RESYNC_STALE_MS - 5_000);
  assert.equal(StubEventSource.instances.length, 2, "a recent frame defers the resync");
  stream.noteVisible(t2 + RESYNC_STALE_MS + 250);
  assert.equal(StubEventSource.instances.length, 3, "staleness since the last frame resyncs");
  StubEventSource.instances[2].close();
  stream.stop();
});

test("stream: the CLOSED-state reconnect path still restarts the stream", async () => {
  StubEventSource.instances = [];
  stubFetch();
  globalAny.EventSource = StubEventSource;
  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    const stream = new HubStream();
    stream.start();
    const first = StubEventSource.instances[0];
    first.fail(true); // readyState CLOSED
    assert.equal(StubEventSource.instances.length, 1, "CLOSED schedules the restart");
    mock.timers.tick(2000);
    assert.ok(first.closed);
    assert.equal(StubEventSource.instances.length, 2, "CLOSED schedules a fresh start");
    // A suspended socket stuck in CONNECTING does not self-restart (that is
    // what resync-on-visible is for), but the state reflects connecting.
    let states: string[] = [];
    stream.onState((s) => states.push(s));
    const second = StubEventSource.instances[1];
    second.fail(false);
    assert.equal(StubEventSource.instances.length, 2, "CONNECTING does not recreate");
    assert.ok(states.includes("connecting"), "the state degrades to connecting");
    stream.stop();
  } finally {
    mock.timers.reset();
  }
});

// ---------------------------------------------------------------- pure model

test("thread push model: state machine and action availability per state", () => {
  const key = '["d","s",1]';
  const other = '["d","s",2]';
  assert.equal(threadPushState("all", [], [], key), "not-subscribed");
  assert.equal(threadPushState("selected", [key], [], key), "subscribed");
  assert.equal(threadPushState("selected", [key], [], other), "not-subscribed");
  assert.equal(threadPushState("all", [key], [], key), "not-subscribed", "mode all ignores threads");
  assert.equal(threadPushState("selected", [key], [key], key), "muted", "muted always wins");
  assert.equal(threadPushState("selected", [], [key], key), "muted");

  assert.deepEqual(threadPushActions("subscribed"), {
    subscribe: false,
    unsubscribe: true,
    mute: true,
    unmute: false,
  });
  assert.deepEqual(threadPushActions("muted"), {
    subscribe: false,
    unsubscribe: false,
    mute: false,
    unmute: true,
  });
  assert.deepEqual(threadPushActions("not-subscribed"), {
    subscribe: true,
    unsubscribe: false,
    mute: true,
    unmute: false,
  });

  assert.equal(threadPushBadge("subscribed").badge, "Subscribed");
  assert.equal(threadPushBadge("subscribed").tone, "positive");
  assert.equal(threadPushBadge("muted").badge, "Muted");
  assert.equal(threadPushBadge("muted").tone, "negative");
  assert.equal(threadPushBadge("not-subscribed").badge, "Not subscribed");
  assert.equal(threadPushBadge("not-subscribed").tone, "neutral");
});

test("settings model: mode summary and auto-subscribe copy", () => {
  assert.deepEqual(subscriptionModeUi("all", 0), {
    label: "All conversations",
    badge: "All conversations",
  });
  assert.deepEqual(subscriptionModeUi("selected", 1), {
    label: "1 selected thread",
    badge: "1 selected thread",
  });
  assert.deepEqual(subscriptionModeUi("selected", 4).badge, "4 selected threads");
  assert.match(autoSubscribeUi(true).label, /Auto-subscribe/);
  assert.match(autoSubscribeUi(true).description, /On\./);
  assert.match(autoSubscribeUi(false).description, /Off\./);
});

// ---------------------------------------------------------------- client helpers

function stubNavigatorPush(endpoint?: string) {
  stubNavigatorGlobal({
    serviceWorker: {
      getRegistration() { return this.ready; }, ready: Promise.resolve(
        endpoint
          ? {
              pushManager: {
                getSubscription: async () => ({ endpoint, toJSON: () => ({ keys: {} }) }),
              },
            }
          : { pushManager: { getSubscription: async () => null } },
      ),
    },
  });
}

test("currentPushSubscriptionId derives the hub's id from the push endpoint", async () => {
  globalAny.Notification = { permission: "granted" };
  const endpoint = "https://push.example/install";
  stubNavigatorPush(endpoint);
  const id = await currentPushSubscriptionId();
  assert.equal(
    id,
    createHash("sha256").update(endpoint).digest("hex").slice(0, 32),
    "same derivation as the hub: sha256(endpoint), 32 hex",
  );
  stubNavigatorPush(undefined);
  assert.equal(await currentPushSubscriptionId(), undefined, "no subscription → no id");
});

const json = (body: unknown, ok = true): Response =>
  ({ ok, status: ok ? 200 : 400, json: async () => body }) as unknown as Response;

test("per-thread client helpers: methods, paths, payloads and safe failures", async () => {
  const calls: { url: string; init?: RequestInit }[] = [];
  globalAny.fetch = (async (url: unknown, init?: RequestInit) => {
    calls.push({ url: String(url), init });
    return json({
      id: "abc",
      mode: "selected",
      threads: ['["d","s",1]'],
      muted: [],
      autoSubscribe: true,
      createdAt: 1,
      updatedAt: 2,
    });
  }) as typeof fetch;
  const key = '["d","s",1]';
  const credential = "t".repeat(64);

  const state = await fetchPushInstallState("abc", credential);
  assert.equal(calls.at(-1)!.url, "/api/notifications/subscriptions/abc/state");
  assert.equal(calls.at(-1)!.init?.method, "GET");
  assert.deepEqual(
    (calls.at(-1)!.init?.headers as Record<string, string>).authorization,
    `Bearer ${credential}`,
  );
  assert.equal(state?.mode, "selected");

  await setPushMode("abc", "all", credential);
  assert.equal(calls.at(-1)!.url, "/api/notifications/subscriptions/abc/mode");
  assert.equal(calls.at(-1)!.init?.method, "PUT");
  assert.deepEqual(JSON.parse(String(calls.at(-1)!.init?.body)), { mode: "all" });

  await setPushAutoSubscribe("abc", false, credential);
  assert.equal(calls.at(-1)!.url, "/api/notifications/subscriptions/abc/auto-subscribe");
  assert.deepEqual(JSON.parse(String(calls.at(-1)!.init?.body)), { enabled: false });

  await pushThreadAction("abc", key, "mute", credential);
  assert.equal(calls.at(-1)!.url, "/api/notifications/subscriptions/abc/threads");
  assert.deepEqual(JSON.parse(String(calls.at(-1)!.init?.body)), { key, action: "mute" });

  await autoSubscribePushThread("abc", key, credential);
  assert.equal(calls.at(-1)!.url, "/api/notifications/subscriptions/abc/auto-subscribe");
  assert.deepEqual(JSON.parse(String(calls.at(-1)!.init?.body)), { key });

  // Failures resolve to undefined instead of throwing.
  globalAny.fetch = (async () => json({}, false)) as typeof fetch;
  assert.equal(await fetchPushInstallState("abc", credential), undefined);
  globalAny.fetch = (async () => {
    throw Error("offline");
  }) as typeof fetch;
  assert.equal(await setPushMode("abc", "all", credential), undefined);
  assert.equal(await pushThreadAction("abc", key, "mute", credential), undefined);
  assert.equal(await autoSubscribePushThread("abc", key, credential), undefined);
});
