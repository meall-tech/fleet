// #101 — FE acceptance, non-browser: per-install presence reporting. The tab
// reports its install id (the hub's subscription id, sha256(endpoint) prefix)
// with every presence report; a transient resolution failure fails open for
// that report and the heartbeat retries; a subscription change re-resolves.
// DOM is stubbed like tests/issue99PushFe.test.ts; no browsers are launched.
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";

import {
  HubStream,
  HEARTBEAT_MS,
} from "../apps/fleet-web-fe/src/client/stream";
import {
  currentPushSubscriptionId,
  onPushSubscriptionChange,
  subscribeToPush,
  unsubscribePush,
} from "../apps/fleet-web-fe/src/pwa/notifications";

// ---------------------------------------------------------------- stubs

const globalAny = globalThis as typeof globalThis & {
  EventSource?: unknown;
  fetch?: unknown;
  Notification?: unknown;
};

let savedEventSource: unknown;
let savedFetch: unknown;
let savedNotification: unknown;
const navigatorDescriptor = Object.getOwnPropertyDescriptor(globalThis, "navigator");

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
  constructor() {
    StubEventSource.instances.push(this);
  }
  close() {
    this.readyState = StubEventSource.CLOSED;
  }
  receive(frame: unknown) {
    this.onmessage?.({ data: JSON.stringify(frame) });
  }
}

type Put = {
  subs: string[];
  focused?: boolean;
  viewing?: string;
  installId?: string;
};
const puts: Put[] = [];
const stubStreamFetch = () => {
  globalAny.fetch = (async (url: unknown, init?: RequestInit) => {
    const match = /\/api\/stream\/[^/]+$/.exec(String(url));
    if (match && init?.method === "PUT") {
      puts.push(JSON.parse(String(init.body)) as Put);
      return { ok: true, status: 200, text: async () => "" } as unknown as Response;
    }
    return { ok: false, status: 404, text: async () => "" } as unknown as Response;
  }) as typeof fetch;
};

const hello = (source: StubEventSource, streamId = "stream-1") =>
  source.receive({ sub: "hello", frame: { type: "stream", streamId } });

const settle = () => new Promise((r) => setTimeout(r, 5));

// ---------------------------------------------------------------- install id

const idOfEndpoint = (endpoint: string) =>
  createHash("sha256").update(endpoint).digest("hex").slice(0, 32);

test("stream: presence reports carry the resolved installId; resolution failure fails open and the heartbeat retries", async () => {
  StubEventSource.instances = [];
  puts.length = 0;
  stubStreamFetch();
  globalAny.EventSource = StubEventSource;
  let fails = 0;
  let calls = 0;
  const stream = new HubStream();
  try {
  stream.setInstallIdResolver(async () => {
    calls++;
    if (calls <= 1) {
      fails++;
      throw new Error("transient");
    }
    return idOfEndpoint("https://push/phone");
  });
  stream.start();
  const source = StubEventSource.instances[0];
  hello(source); // triggers the connect-time resolution (fails: transient)
  await settle();
  assert.equal(fails, 1, "the first resolution attempt failed");
  assert.equal(puts.length, 0, "a failed resolution schedules no PUT yet");

  // A presence change PUTs immediately (anonymous: the last resolution
  // failed); the next resolution (heartbeat) then succeeds and rides out.
  stream.presence(true, '["d","s",1]');
  await settle();
  assert.deepEqual(
    puts[0],
    { subs: [], focused: true, viewing: '["d","s",1]' },
    "a transient resolution failure fails open: the report is anonymous",
  );
  await stream.refreshInstallId();
  await settle();
  assert.deepEqual(
    puts.at(-1),
    { subs: [], focused: true, viewing: '["d","s",1]', installId: idOfEndpoint("https://push/phone") },
    "a successful resolution rides the presence report",
  );
  } finally {
    stream.stop();
  }
});

test("stream: an unchanged installId does not re-PUT; a changed one does, and unsubscribed reports anonymously", async () => {
  StubEventSource.instances = [];
  puts.length = 0;
  stubStreamFetch();
  globalAny.EventSource = StubEventSource;
  let resolution: string | undefined = idOfEndpoint("https://push/phone");
  const stream = new HubStream();
  stream.setInstallIdResolver(async () => resolution);
  stream.start();
  const source = StubEventSource.instances[0];
  hello(source);
  await settle();
  stream.presence(true, '["d","s",1]');
  await settle();
  puts.length = 0;

  // Unchanged value: no extra PUT is triggered by the id itself.
  await stream.refreshInstallId();
  await settle();
  assert.equal(puts.length, 0, "an unchanged installId never re-PUTs");

  // The subscription changed (re-subscribe): the next report carries the new id.
  resolution = idOfEndpoint("https://push/phone-2");
  await stream.refreshInstallId();
  await settle();
  assert.deepEqual(
    puts.at(-1),
    { subs: [], focused: true, viewing: '["d","s",1]', installId: idOfEndpoint("https://push/phone-2") },
    "a subscription change re-resolves and PUTs the new installId",
  );
  puts.length = 0;

  // Unsubscribed: reports without installId (anonymous, never suppresses).
  resolution = undefined;
  await stream.refreshInstallId();
  await settle();
  assert.deepEqual(
    puts.at(-1),
    { subs: [], focused: true, viewing: '["d","s",1]' },
    "no subscription reports anonymously",
  );
  stream.stop();
});

test("stream: a heartbeat re-resolves the install id (subscription changes are picked up within one cadence)", async () => {
  StubEventSource.instances = [];
  puts.length = 0;
  stubStreamFetch();
  globalAny.EventSource = StubEventSource;
  const { mock } = await import("node:test");
  mock.timers.enable({ apis: ["setInterval"] });
  let resolution: string | undefined = idOfEndpoint("https://push/phone");
  const stream = new HubStream();
  try {
    stream.setInstallIdResolver(async () => resolution);
    stream.start();
    const source = StubEventSource.instances[0];
    hello(source, "stream-9");
    await settle();
    stream.presence(false);
    await settle();
    puts.length = 0;

    // The browser rotated the subscription (pushsubscriptionchange): the
    // next 15 s heartbeat re-resolves and reports the new id.
    resolution = idOfEndpoint("https://push/rotated");
    await mock.timers.tick(HEARTBEAT_MS);
    await settle();
    assert.ok(puts.length >= 1, "the heartbeat PUT fires at the 15 s cadence");
    assert.deepEqual(
      puts.find((p) => p.focused !== undefined),
      { subs: [], focused: false, installId: idOfEndpoint("https://push/rotated") },
      "the heartbeat carries the freshly resolved installId",
    );
  } finally {
    stream.stop();
    mock.timers.reset();
  }
});

test("currentPushSubscriptionId derives the hub's subscription id from the endpoint", async () => {
  globalAny.Notification = { permission: "granted" };
  const sub = {
    endpoint: "https://push/x",
    toJSON: () => ({ keys: {} }),
  } as unknown as PushSubscription;
  const { pushSubscription } = await import("../apps/fleet-web-fe/src/pwa/notifications");
  const original = globalAny.navigator;
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: {
      ...globalThis.navigator,
      serviceWorker: {
        getRegistration() { return this.ready; }, ready: Promise.resolve({
          pushManager: { getSubscription: async () => sub },
        }),
      },
    },
  });
  try {
    assert.equal(await currentPushSubscriptionId(), idOfEndpoint("https://push/x"));
    // No subscription: undefined (the report goes out anonymous).
    Object.defineProperty(globalThis, "navigator", {
      configurable: true,
      value: {
        ...globalThis.navigator,
        serviceWorker: { getRegistration() { return this.ready; }, ready: Promise.resolve({ pushManager: { getSubscription: async () => null } }) },
      },
    });
    assert.equal(await currentPushSubscriptionId(), undefined);
  } finally {
    Object.defineProperty(globalThis, "navigator", original ? { configurable: true, value: original } : {
      configurable: true,
      value: undefined,
    });
    void pushSubscription;
  }
});

// ---------------------------------------------------------------- change hook

test("onPushSubscriptionChange fires on subscribe success, unsubscribe and not on failed attempts", async () => {
  let fired = 0;
  const detach = onPushSubscriptionChange(() => fired++);
  assert.equal(fired, 0, "registering never fires");

  // subscribe success
  stubNotification("granted");
  globalAny.Notification = { permission: "granted" };
  const sub = makeSubscription("https://push/hook");
  stubNavigator(Promise.resolve({ pushManager: { getSubscription: async () => sub, subscribe: async () => sub } }));
  stubFetch((url, init) => {
    if (String(url) === "/api/notifications/feature")
      return json({ available: true, publicKey: REAL_KEY });
    assert.equal(init?.method, "POST");
    return json({});
  });
  assert.equal(await subscribeToPush("op-key"), "subscribed");
  assert.equal(fired, 1, "a successful subscribe notifies the listeners");

  // unsubscribe success
  const sub2 = makeSubscription("https://push/hook2");
  stubNavigator(Promise.resolve({ pushManager: { getSubscription: async () => sub2 } }));
  stubFetch((url, init) => {
    if (String(url) === "/api/notifications/feature")
      return json({ available: true, publicKey: REAL_KEY });
    assert.equal(init?.method, "DELETE");
    return json({});
  });
  assert.equal(await unsubscribePush("op-key"), true);
  assert.equal(fired, 2, "a successful unsubscribe notifies the listeners");

  // failed subscribe does not notify
  stubFetch((url) =>
    String(url) === "/api/notifications/feature"
      ? json({ available: true, publicKey: REAL_KEY })
      : json({}, false, 403),
  );
  assert.equal(await subscribeToPush("op-key"), "failed");
  assert.equal(fired, 2, "a failed subscribe never notifies");

  detach();
  const sub3 = makeSubscription("https://push/hook3");
  stubNavigator(Promise.resolve({ pushManager: { getSubscription: async () => sub3, subscribe: async () => sub3 } }));
  stubFetch((url) =>
    String(url) === "/api/notifications/feature"
      ? json({ available: true, publicKey: REAL_KEY })
      : json({}),
  );
  assert.equal(await subscribeToPush("op-key"), "subscribed");
  assert.equal(fired, 2, "a detached listener is no longer notified");
});

// ---------------------------------------------------------------- shared stub helpers (copied minimal)

const REAL_KEY = "BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeJH9l2HmQ-FZqGnKqWmLwKq5f8P2Z9nE1XvJmXkYz0AbCdEfGhI";

interface StubSubscription {
  endpoint: string;
  toJSON(): { keys: Record<string, string> };
  unsubscribe(): Promise<boolean>;
}

function makeSubscription(endpoint: string): StubSubscription {
  return {
    endpoint,
    toJSON() {
      return { keys: { p256dh: `p-${endpoint}`, auth: `a-${endpoint}` } };
    },
    async unsubscribe() {
      return true;
    },
  };
}

function stubNavigator(swReady?: Promise<unknown>) {
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: { ...globalThis.navigator, ...(swReady ? { serviceWorker: { getRegistration() { return this.ready; }, ready: swReady } } : {}) },
  });
}

function stubFetch(handler: (url: string, init?: RequestInit) => Response | Promise<Response>) {
  globalAny.fetch = (async (url: unknown, init?: RequestInit) =>
    handler(String(url), init)) as typeof fetch;
}

function json(body: unknown, ok = true, status = 200): Response {
  return {
    ok,
    status,
    json: async () => body,
  } as unknown as Response;
}

function stubNotification(permission: string) {
  globalAny.Notification = { permission };
}

test("push identity discovery settles when SW readiness never resolves and no worker exists", async () => {
  const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  const originalNotification = globalAny.Notification;
  globalAny.Notification = { permission: "default" };
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: { serviceWorker: {
      ready: new Promise(() => {}),
      getRegistration: async () => undefined,
    } },
  });
  try {
    const result = await Promise.race([
      currentPushSubscriptionId(),
      new Promise((_, reject) => setTimeout(() => reject(Error("discovery waited for a nonexistent worker")), 200)),
    ]);
    assert.equal(result, undefined);
  } finally {
    if (originalNavigator) Object.defineProperty(globalThis, "navigator", originalNavigator);
    else Reflect.deleteProperty(globalThis, "navigator");
    globalAny.Notification = originalNotification;
  }
});
