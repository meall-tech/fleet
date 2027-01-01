// #97 FE acceptance: remote-browser push fallback. Extends issue95PushFe.test.ts
// with the scoped push-registration token path — subscribeToPush /
// unsubscribePush / listenPushResync fall back to the token from
// GET /api/notifications/register-token when management yields no operator
// key, and the operator-key path stays untouched. Non-browser: fetch and
// navigator are stubbed; no browsers, existing fixtures untouched.
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";

import {
  listenPushResync,
  fetchRegisterToken,
  resolvePushCredential,
  subscribeToPush,
  unsubscribePush,
} from "../apps/fleet-web-fe/src/pwa/notifications";

const globalAny = globalThis as typeof globalThis & {
  Notification?: unknown;
  fetch?: unknown;
};

const navigatorDescriptor = Object.getOwnPropertyDescriptor(globalThis, "navigator");

interface StubPushSubscription {
  endpoint: string;
  toJSON(): { keys: Record<string, string> };
  unsubscribe(): Promise<boolean>;
}

interface StubRegistration {
  pushManager: {
    getSubscription(): Promise<StubPushSubscription | null>;
    subscribe(options: { userVisibleOnly: boolean; applicationServerKey: unknown }):
      Promise<StubPushSubscription>;
  };
}

function stubNavigator(swReady?: Promise<StubRegistration>) {
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: { ...globalThis.navigator, ...(swReady ? { serviceWorker: { getRegistration() { return this.ready; }, ready: swReady } } : {}) },
  });
}

function restoreNavigator() {
  if (navigatorDescriptor)
    Object.defineProperty(globalThis, "navigator", navigatorDescriptor);
}

function stubNotification(permission: string) {
  globalAny.Notification = { permission };
}

function makeSubscription(endpoint: string): StubPushSubscription & { unsubscribed: boolean } {
  return {
    endpoint,
    unsubscribed: false,
    toJSON() {
      return { keys: { p256dh: `p256dh-${endpoint}`, auth: `auth-${endpoint}` } };
    },
    async unsubscribe() {
      this.unsubscribed = true;
      return true;
    },
  };
}

const REAL_KEY = "BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeJH9l2HmQ-FZqGnKqWmLwKq5f8P2Z9nE1XvJmXkYz0AbCdEfGhI";
const TOKEN = "f".repeat(64);
const OPERATOR_KEY = "e".repeat(64);

let savedFetch: typeof globalThis.fetch | undefined;

beforeEach(() => {
  savedFetch = globalAny.fetch;
});

afterEach(() => {
  globalAny.fetch = savedFetch;
  globalAny.Notification = undefined;
  delete (globalAny as { Notification?: unknown }).Notification;
  restoreNavigator();
});

type FetchLog = { url: string; method?: string; authorization?: string; body?: unknown };
let calls: FetchLog[] = [];

function stubFetch(handler: (url: string, init?: RequestInit) => Response | Promise<Response>) {
  calls = [];
  globalAny.fetch = (async (url: unknown, init?: RequestInit) => {
    const i = init as RequestInit | undefined;
    calls.push({
      url: String(url),
      method: i?.method ?? "GET",
      authorization: (i?.headers as Record<string, string>)?.authorization,
      body: i?.body === undefined ? undefined : JSON.parse(String(i.body)),
    });
    return handler(String(url), i);
  }) as typeof fetch;
}

function json(body: unknown, ok = true, status = 200): Response {
  return { ok, status, json: async () => body } as unknown as Response;
}

// ------------------------------------------------------------ fetchRegisterToken

test("fetchRegisterToken returns the hub's scoped token and only a valid 64-hex one", async () => {
  stubFetch((url) => {
    assert.equal(url, "/api/notifications/register-token");
    return json({ token: TOKEN });
  });
  assert.equal(await fetchRegisterToken(), TOKEN);

  stubFetch(() => json({ token: "short" }));
  assert.equal(await fetchRegisterToken(), "", "malformed tokens are ignored");

  stubFetch(() => json({}, false, 404));
  assert.equal(await fetchRegisterToken(), "");

  globalAny.fetch = (async () => {
    throw new Error("offline");
  }) as typeof fetch;
  assert.equal(await fetchRegisterToken(), "");
});

test("resolvePushCredential prefers the operator key and otherwise falls back to the token", async () => {
  assert.equal(await resolvePushCredential(OPERATOR_KEY), OPERATOR_KEY);
  stubFetch((url) =>
    url === "/api/notifications/register-token" ? json({ token: TOKEN }) : json({}, false, 404),
  );
  assert.equal(await resolvePushCredential(""), TOKEN);
});

// ------------------------------------------------- subscribeToPush remote path

test("subscribeToPush('') falls back to the scoped registration token (remote browser)", async () => {
  stubNotification("granted");
  const fresh = makeSubscription("https://push/remote-1");
  stubNavigator(
    Promise.resolve({
      pushManager: {
        async getSubscription() {
          return null;
        },
        async subscribe() {
          return fresh;
        },
      },
    }),
  );
  stubFetch((url) => {
    switch (url) {
      case "/api/network/management":
        return json({ enabled: false });
      case "/api/notifications/register-token":
        return json({ token: TOKEN });
      case "/api/notifications/feature":
        return json({ available: true, publicKey: REAL_KEY });
      case "/api/notifications/subscriptions":
        return json({});
      default:
        return json({}, false, 500);
    }
  });
  assert.equal(await subscribeToPush(""), "subscribed");
  assert.deepEqual(
    calls.map((c) => `${c.method} ${c.url}`),
    [
      "GET /api/notifications/feature",
      "GET /api/notifications/register-token",
      "POST /api/notifications/subscriptions",
    ],
  );
  const post = calls.find((c) => c.url === "/api/notifications/subscriptions");
  assert.equal(post?.authorization, `Bearer ${TOKEN}`);
  assert.deepEqual(post?.body, { endpoint: "https://push/remote-1", keys: fresh.toJSON().keys });
  assert.equal(fresh.unsubscribed, false);
});

test("subscribeToPush never touches the register-token endpoint when an operator key exists", async () => {
  stubNotification("granted");
  stubNavigator(
    Promise.resolve({
      pushManager: {
        async getSubscription() {
          return makeSubscription("https://push/local-1");
        },
        async subscribe() {
          throw new Error("should not subscribe again");
        },
      },
    }),
  );
  stubFetch((url) => {
    assert.notEqual(url, "/api/notifications/register-token");
    if (url === "/api/notifications/feature") return json({ available: true, publicKey: REAL_KEY });
    return json({});
  });
  assert.equal(await subscribeToPush(OPERATOR_KEY), "subscribed");
  assert.equal(
    calls.find((c) => c.url === "/api/notifications/subscriptions")?.authorization,
    `Bearer ${OPERATOR_KEY}`,
    "the loopback operator-key path is unchanged",
  );
});

test("subscribeToPush('') fails cleanly when no register token is available (rollback kept)", async () => {
  stubNotification("granted");
  const fresh = makeSubscription("https://push/remote-2");
  stubNavigator(
    Promise.resolve({
      pushManager: {
        async getSubscription() {
          return null;
        },
        async subscribe() {
          return fresh;
        },
      },
    }),
  );
  stubFetch((url) =>
    url === "/api/notifications/feature"
      ? json({ available: true, publicKey: REAL_KEY })
      : json({}, false, 403),
  );
  assert.equal(await subscribeToPush(""), "failed");
  assert.equal(fresh.unsubscribed, true, "the #95 rollback still protects browser quota");
  assert.deepEqual(calls.filter((c) => c.url === "/api/notifications/register-token").length, 1);
});

// ----------------------------------------------------------- listenPushResync

test("listenPushResync re-syncs with the scoped token when management is disabled", async () => {
  stubNotification("granted");
  const sw = stubbedServiceWorker();
  const got: string[] = [];
  stubFetch((url) =>
    url === "/api/network/management"
      ? json({ enabled: false })
      : json({ token: TOKEN }),
  );
  const detach = listenPushResync(async (key) => { got.push(key); });
  sw.dispatchEvent({ data: { type: "fleet:push-resync" } });
  await until(() => got.length > 0);
  assert.deepEqual(got, [TOKEN], "the remote path re-syncs with the scoped token");
  detach();
});

test("listenPushResync still prefers the operator key when management is enabled", async () => {
  stubNotification("granted");
  const sw = stubbedServiceWorker();
  const got: string[] = [];
  stubFetch((url) => {
    assert.notEqual(url, "/api/notifications/register-token");
    return url === "/api/network/management"
      ? json({ enabled: true, operatorKey: OPERATOR_KEY })
      : json({});
  });
  const detach = listenPushResync(async (key) => { console.error("CB", key); got.push(key); });
  sw.dispatchEvent({ data: { type: "fleet:push-resync" } });
  await until(() => got.length > 0);
  assert.deepEqual(got, [OPERATOR_KEY]);
  detach();
});

// ------------------------------------------------------------ unsubscribePush

test("unsubscribePush deletes via the scoped token when no operator key exists", async () => {
  stubNotification("granted");
  const existing = makeSubscription("https://push/remote-unsub");
  stubNavigator(Promise.resolve({
    pushManager: {
      async getSubscription() {
        return existing;
      },
      async subscribe() {
        throw new Error("unused");
      },
    },
  }));
  stubFetch((url) =>
    url === "/api/notifications/register-token" ? json({ token: TOKEN }) : json({}),
  );
  assert.equal(await unsubscribePush(""), true);
  const del = calls.find((c) => c.url?.startsWith("/api/notifications/subscriptions/"));
  assert.equal(del?.method, "DELETE");
  assert.equal(del?.authorization, `Bearer ${TOKEN}`);
  assert.equal(existing.unsubscribed, true);
});

// ----------------------------------------------------------------- stub extras

function stubbedServiceWorker() {
  const listeners: Array<(event: { type?: unknown }) => void> = [];
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: {
      ...globalThis.navigator,
      serviceWorker: {
        getRegistration() { return this.ready; }, ready: Promise.resolve({ pushManager: {} } as unknown as StubRegistration),
        addEventListener: (_t: string, fn: (event: { type?: unknown }) => void) =>
          listeners.push(fn),
        removeEventListener: (_t: string, fn: (event: { type?: unknown }) => void) => {
          const i = listeners.indexOf(fn);
          if (i >= 0) listeners.splice(i, 1);
        },
      },
    },
  });
  return {
    dispatchEvent(event: { type?: unknown }) { for (const fn of listeners) fn(event); },
  };
}

async function until(predicate: () => boolean, ms = 1000): Promise<void> {
  const start = Date.now();
  while (!predicate()) {
    if (Date.now() - start > ms) throw new Error("condition not met in time");
    await new Promise((r) => setTimeout(r, 5));
  }
}
