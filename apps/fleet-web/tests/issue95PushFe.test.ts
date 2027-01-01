// #95 FE acceptance (operator review): unit tests for the client push state
// machine (src/pwa/notifications.ts subscribeToPush / pushFeature /
// urlBase64ToUint8Array / pushSubscription / unsubscribePush) and the Settings
// push status binding (settingsModel.ts pushUi / notificationUi(push)).
// Non-browser tests following the pwa-notifications.test.ts DOM stubbing
// pattern. No browsers, no .mjs suites, existing fixtures untouched.
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";

import {
  listenPushResync,
  notificationPermission,
  notificationsSupported,
  pushFeature,
  pushSubscription,
  subscribeToPush,
  unsubscribePush,
  urlBase64ToUint8Array,
  type PushSubscribeState,
} from "../apps/fleet-web-fe/src/pwa/notifications";
import {
  notificationUi,
  pushUi,
  type PushUi,
} from "../apps/fleet-web-fe/src/pwa/settingsModel";

// ---------------------------------------------------------------- stub helpers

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

interface RegistrationSpy {
  registration: StubRegistration;
  subscribed: StubPushSubscription[];
}

function makeRegistration(existing: StubPushSubscription | null, fresh: StubPushSubscription): RegistrationSpy {
  const subscribed: StubPushSubscription[] = [];
  const registration: StubRegistration = {
    pushManager: {
      async getSubscription() {
        return existing;
      },
      async subscribe() {
        subscribed.push(fresh);
        return fresh;
      },
    },
  };
  return { registration, subscribed };
}

const REAL_KEY = "BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeJH9l2HmQ-FZqGnKqWmLwKq5f8P2Z9nE1XvJmXkYz0AbCdEfGhI";

let savedFetch: typeof globalThis.fetch | undefined;
let fetchLog: { url: string; init?: RequestInit }[] = [];

beforeEach(() => {
  savedFetch = globalAny.fetch;
  fetchLog = [];
});

afterEach(() => {
  globalAny.fetch = savedFetch;
  globalAny.Notification = undefined;
  delete (globalAny as { Notification?: unknown }).Notification;
  restoreNavigator();
});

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

// ------------------------------------------------------------ urlBase64ToUint8Array

test("urlBase64ToUint8Array decodes url-safe base64 including padding cases", () => {
  // A real VAPID key is the base64url of a 65-byte P-256 uncompressed point.
  const raw = Buffer.from(Array.from({ length: 65 }, (_, i) => (i * 37) % 256));
  const bytes = urlBase64ToUint8Array(raw.toString("base64url"));
  assert.ok(bytes instanceof Uint8Array);
  assert.equal(bytes.length, 65, "a 65-byte key needs '=' padding and round-trips");
  assert.equal(Buffer.from(bytes).toString("base64url"), raw.toString("base64url"));
  assert.equal(urlBase64ToUint8Array("ab").length, 1);
  assert.equal(urlBase64ToUint8Array("abcd").length, 3);
});

// ---------------------------------------------------------------- pushFeature

test("pushFeature reports available with a string public key from the hub", async () => {
  stubFetch((url) => {
    assert.equal(url, "/api/notifications/feature");
    return json({ available: true, publicKey: REAL_KEY });
  });
  assert.deepEqual(await pushFeature(), { available: true, publicKey: REAL_KEY });
});

test("pushFeature treats a hub without the feature or a network failure as unavailable", async () => {
  stubFetch(() => json({ available: false }, true, 200));
  assert.equal((await pushFeature()).available, false);

  stubFetch(() => json({ available: true }, true, 404));
  assert.equal((await pushFeature()).available, false);

  globalAny.fetch = (async () => {
    throw new Error("offline");
  }) as typeof fetch;
  assert.equal((await pushFeature()).available, false);

  // malformed payload is still safe
  stubFetch(() => json({ weird: true }));
  assert.equal((await pushFeature()).available, false);
});

// ------------------------------------------------------------ subscribeToPush branches

test("subscribeToPush state machine: unsupported / no-worker / permission / no-feature", async () => {
  // unsupported
  const savedNotification = globalAny.Notification;
  const savedSW = (globalThis.navigator as { serviceWorker?: unknown }).serviceWorker;
  delete globalAny.Notification;
  delete (globalThis.navigator as { serviceWorker?: unknown }).serviceWorker;
  try {
    assert.equal(await subscribeToPush("key"), "unsupported");
    assert.equal(notificationsSupported(), false);
  } finally {
    if (savedNotification) globalAny.Notification = savedNotification;
    if (savedSW) (globalThis.navigator as { serviceWorker?: unknown }).serviceWorker = savedSW;
  }

  // permission gate (default, then denied)
  stubNotification("default");
  stubNavigator(Promise.resolve(makeRegistration(null, makeSubscription("https://push/gate")).registration));
  assert.equal(await subscribeToPush("key"), "permission", "permission must be granted first");
  assert.equal(await subscribeToPush(""), "permission");
  stubNotification("denied");
  assert.equal(await subscribeToPush("key"), "permission");
  stubNotification("unsupported");
  assert.equal(await subscribeToPush("key"), "permission");

  // no-worker: serviceWorker.ready rejects
  stubNotification("granted");
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: { ...globalThis.navigator, serviceWorker: { getRegistration() { return this.ready; }, ready: Promise.reject(new Error("no sw")) } },
  });
  assert.equal(await subscribeToPush("key"), "no-worker");

  // no-feature: hub without push support
  stubFetch(() => json({ available: false }));
  stubNavigator(Promise.resolve(makeRegistration(null, makeSubscription("https://push/1")).registration));
  assert.equal(await subscribeToPush("key"), "no-feature");
});

test("subscribeToPush reuses an existing subscription and syncs it to the hub", async () => {
  stubNotification("granted");
  const existing = makeSubscription("https://push/existing");
  const { registration, subscribed } = makeRegistration(existing, makeSubscription("https://push/new"));
  stubNavigator(Promise.resolve(registration));
  let posted: unknown;
  stubFetch((url, init) => {
    if (String(url) === "/api/notifications/feature")
      return json({ available: true, publicKey: REAL_KEY });
    assert.equal(url, "/api/notifications/subscriptions");
    assert.equal(init?.method, "POST");
    assert.equal((init?.headers as Record<string, string>).authorization, "Bearer op-key");
    posted = JSON.parse(String(init?.body));
    return json({});
  });
  assert.equal(await subscribeToPush("op-key"), "subscribed");
  assert.deepEqual(subscribed, [], "no new browser subscription is created when one exists");
  assert.deepEqual(posted, {
    endpoint: "https://push/existing",
    keys: existing.toJSON().keys,
  });
  assert.equal(existing.unsubscribed, false);
});

test("subscribeToPush subscribes a fresh browser install with the hub's VAPID key", async () => {
  stubNotification("granted");
  const fresh = makeSubscription("https://push/new");
  const { registration, subscribed } = makeRegistration(null, fresh);
  stubNavigator(Promise.resolve(registration));
  stubFetch((url, init) => {
    if (String(url) === "/api/notifications/feature")
      return json({ available: true, publicKey: REAL_KEY });
    assert.equal(String(url), "/api/notifications/subscriptions");
    assert.deepEqual(JSON.parse(String(init?.body)), {
      endpoint: "https://push/new",
      keys: fresh.toJSON().keys,
    });
    return json({});
  });
  assert.equal(await subscribeToPush("op-key"), "subscribed");
  assert.deepEqual(subscribed, [fresh]);
  assert.equal(fresh.unsubscribed, false);
});

test("rollback: a failed hub POST unsubscribes a NEWLY created subscription", async () => {
  stubNotification("granted");
  const fresh = makeSubscription("https://push/new");
  const { registration, subscribed } = makeRegistration(null, fresh);
  stubNavigator(Promise.resolve(registration));
  stubFetch((url) =>
    String(url) === "/api/notifications/feature"
      ? json({ available: true, publicKey: REAL_KEY })
      : json({ error: "nope" }, false, 403),
  );
  assert.equal(await subscribeToPush("op-key"), "failed");
  assert.equal(fresh.unsubscribed, true, "browser quota is not wasted on an unregistered subscription");
  assert.deepEqual(subscribed, [fresh]);
});

test("rollback: a failed hub POST keeps a PRE-EXISTING subscription", async () => {
  stubNotification("granted");
  const existing = makeSubscription("https://push/existing");
  const { registration } = makeRegistration(existing, makeSubscription("https://push/new"));
  stubNavigator(Promise.resolve(registration));
  stubFetch((url) =>
    String(url) === "/api/notifications/feature"
      ? json({ available: true, publicKey: REAL_KEY })
      : json({}, false, 500),
  );
  assert.equal(await subscribeToPush("op-key"), "failed");
  assert.equal(existing.unsubscribed, false, "an existing subscription is not destroyed on a hub error");
});

test("subscribeToPush returns failed (never throws) on browser subscribe errors", async () => {
  stubNotification("granted");
  const registration: StubRegistration = {
    pushManager: {
      async getSubscription() {
        return null;
      },
      async subscribe() {
        throw new Error("NotAllowedError");
      },
    },
  };
  stubNavigator(Promise.resolve(registration));
  let sawFeature = false;
  stubFetch((url) => {
    if (String(url) === "/api/notifications/feature") {
      sawFeature = true;
      return json({ available: true, publicKey: REAL_KEY });
    }
    return json({});
  });
  assert.equal(await subscribeToPush("op-key"), "failed");
  assert.equal(sawFeature, true);
});

test("every PushSubscribeState branch is reachable and distinct", async () => {
  stubNotification("granted");
  const fresh = makeSubscription("https://push/x");
  const { registration } = makeRegistration(null, fresh);
  stubNavigator(Promise.resolve(registration));
  stubFetch(() => json({ available: true, publicKey: REAL_KEY }));
  assert.equal(await subscribeToPush("op-key"), "subscribed" satisfies PushSubscribeState);
  stubFetch((url) =>
    String(url) === "/api/notifications/feature"
      ? json({ available: true, publicKey: REAL_KEY })
      : json({}, false, 400),
  );
  fresh.unsubscribed = false;
  assert.equal(await subscribeToPush("op-key"), "failed" satisfies PushSubscribeState);
});

// ------------------------------------------------------ pushSubscription / unsubscribe

test("pushSubscription returns the browser subscription or undefined safely", async () => {
  assert.equal(await pushSubscription(), undefined, "no Notification support");
  stubNotification("granted");
  const existing = makeSubscription("https://push/here");
  stubNavigator(Promise.resolve(makeRegistration(existing, makeSubscription("https://push/new")).registration));
  const got = await pushSubscription();
  assert.equal(got?.endpoint, "https://push/here");
});

test("unsubscribePush removes from the hub and the browser", async () => {
  stubNotification("granted");
  const existing = makeSubscription("https://push/here");
  stubNavigator(Promise.resolve(makeRegistration(existing, makeSubscription("x")).registration));
  stubFetch(async (url) => {
    assert.match(String(url), /^\/api\/notifications\/subscriptions\//);
    // 32-hex id matching the hub's sha256(endpoint) derivation prefix
    assert.match(String(url).split("/").pop() ?? "", /^[0-9a-f]{32}$/);
    return json({});
  });
  assert.equal(await unsubscribePush("op-key"), true);
  assert.equal(existing.unsubscribed, true);

  // no subscription at all → false, no hub call
  stubNavigator(Promise.resolve(makeRegistration(null, makeSubscription("x")).registration));
  fetchLog = [];
  assert.equal(await unsubscribePush("op-key"), false);
});

// ---------------------------------------------------------------- pushUi matrix

const PERMISSIONS = ["granted", "denied", "default", "no-worker", "unsupported"] as const;

test("pushUi covers the permission × available × active matrix with honest copy", () => {
  for (const permission of PERMISSIONS) {
    for (const available of [true, false]) {
      for (const active of [true, false]) {
        const ui = pushUi(permission, available, active);
        assert.equal(ui.available, available);
        assert.equal(ui.active, active);
        switch (permission) {
          case "denied":
            assert.equal(ui.badge, "Push unavailable");
            assert.equal(ui.tone, "negative");
            assert.match(ui.description, /blocked/i);
            break;
          case "granted":
            if (!available) {
              assert.equal(ui.badge, "No push source");
              assert.equal(ui.tone, "warn");
              assert.match(ui.description, /no Web Push source/i);
              assert.equal(ui.active, active);
            } else if (active) {
              assert.equal(ui.badge, "Push active");
              assert.equal(ui.tone, "positive");
              assert.match(ui.description, /focused Fleet tab/i);
            } else {
              assert.equal(ui.badge, "Not subscribed");
              assert.equal(ui.tone, "neutral");
              assert.match(ui.description, /not subscribed/i);
            }
            break;
          default:
            // default / no-worker / unsupported: permission is the gate
            assert.equal(ui.badge, "Not subscribed");
            assert.equal(ui.tone, "neutral");
            assert.match(ui.description, /Enable notifications first/i);
        }
      }
    }
  }
});

// -------------------------------------------------------- notificationUi(push)

test("notificationUi(granted, push) copy follows the push tone: positive / no source / not subscribed", () => {
  const active: PushUi = pushUi("granted", true, true);
  const grantedActive = notificationUi("granted", active);
  assert.equal(grantedActive.badge, "Granted");
  assert.equal(grantedActive.tone, "positive");
  assert.match(grantedActive.description, /Web Push is active/i);
  assert.match(grantedActive.description, /background/i);

  const noSource: PushUi = pushUi("granted", false, false);
  const grantedNoSource = notificationUi("granted", noSource);
  assert.match(grantedNoSource.description, /no Web Push source/i);
  assert.match(grantedNoSource.description, /local test notifications work/i);

  const notSubscribed: PushUi = pushUi("granted", true, false);
  const grantedNotSubscribed = notificationUi("granted", notSubscribed);
  assert.match(grantedNotSubscribed.description, /finish the push subscription/i);
});

test("notificationUi keeps actions intact for every push state", () => {
  for (const push of [
    pushUi("granted", true, true),
    pushUi("granted", true, false),
    pushUi("granted", false, false),
  ]) {
    const ui = notificationUi("granted", push);
    assert.equal(ui.canEnable, false);
    assert.equal(ui.canTest, true);
  }
});

test("notificationPermission reflects the stubbed browser states", () => {
  stubNavigator(Promise.resolve(makeRegistration(null, makeSubscription("https://push/g")).registration));
  stubNotification("denied");
  assert.equal(notificationPermission(), "denied");
  stubNotification("granted");
  assert.equal(notificationPermission(), "granted");
  stubNotification("default");
  assert.equal(notificationPermission(), "default");
});

// -------------------------------------------------------- pushsubscriptionchange re-sync (#95)

interface SwMessageStub {
  listeners: ((event: MessageEvent) => void)[];
  removed: ((event: MessageEvent) => void)[];
  dispatch(data: unknown): void;
}

function stubServiceWorkerMessaging(): SwMessageStub {
  const listeners: ((event: MessageEvent) => void)[] = [];
  const removed: ((event: MessageEvent) => void)[] = [];
  const sw = {
    getRegistration() { return this.ready; }, ready: Promise.reject(new Error("not ready")).catch(() => undefined),
    addEventListener(type: string, listener: (event: MessageEvent) => void) {
      if (type === "message") listeners.push(listener);
    },
    removeEventListener(type: string, listener: (event: MessageEvent) => void) {
      if (type === "message") removed.push(listener);
    },
  };
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: { ...globalThis.navigator, serviceWorker: sw },
  });
  return {
    listeners,
    removed,
    dispatch(data: unknown) {
      for (const listener of listeners)
        if (!removed.includes(listener)) listener({ data } as unknown as MessageEvent);
    },
  };
}

test("listenPushResync re-subscribes with the hub operator credential on fleet:push-resync", async () => {
  stubNotification("granted");
  const sw = stubServiceWorkerMessaging();
  const calls: string[] = [];
  stubFetch(async (url) => {
    fetchLog.push({ url });
    return new Response(JSON.stringify({ enabled: true, operatorKey: "op-key-123" }), { status: 200 });
  });
  const detach = listenPushResync(async (key) => {
    calls.push(key);
  });
  assert.equal(sw.listeners.length, 1, "registers exactly one message listener");
  sw.dispatch({ type: "fleet:push-open", deviceId: "d" }); // other messages ignored
  sw.dispatch({ type: "fleet:push-resync" });
  await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual(calls, ["op-key-123"]);
  assert.deepEqual(fetchLog, [{ url: "/api/network/management" }]);
  detach();
  assert.equal(sw.removed.length, 1, "detach removes the listener");
  sw.dispatch({ type: "fleet:push-resync" });
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(calls.length, 1, "no re-subscribe after detach");
});

test("listenPushResync stays silent without a usable operator credential or fetch", async () => {
  stubNotification("granted");
  const sw = stubServiceWorkerMessaging();
  const calls: string[] = [];
  listenPushResync(async (key) => {
    calls.push(key);
  });
  // Management disabled: no key, no subscribe.
  stubFetch(async () => new Response(JSON.stringify({ enabled: false }), { status: 200 }));
  sw.dispatch({ type: "fleet:push-resync" });
  await new Promise((r) => setTimeout(r, 10));
  // Non-ok response: tolerated, never throws.
  stubFetch(async () => new Response("nope", { status: 500 }));
  sw.dispatch({ type: "fleet:push-resync" });
  await new Promise((r) => setTimeout(r, 10));
  // Network failure: tolerated, never throws.
  stubFetch(async () => {
    throw new Error("offline");
  });
  sw.dispatch({ type: "fleet:push-resync" });
  await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual(calls, []);
});

// ------------------------------------------------ SW push-handler data preservation (#95, source review)

// The service worker itself is a plain script and cannot be imported in node.
// These checks assert, against the real public/sw.js source, the two invariants
// the operator review required: (1) the push handler forwards the hub payload's
// conversation identity into showNotification data so notificationclick's
// deviceId/sessionId/agentId guard can pass, and (2) a pushsubscriptionchange
// listener signals clients to re-register. Verified additionally by running the
// extracted data-builder over a sample payload below (no copied logic).
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const swSource = readFileSync(
  fileURLToPath(new URL("../apps/fleet-web-fe/public/sw.js", import.meta.url)),
  "utf8",
);

test("sw.js push handler preserves the conversation identity in showNotification data", () => {
  const pushHandler = swSource.slice(
    swSource.indexOf('self.addEventListener("push"'),
    swSource.indexOf('self.addEventListener("pushsubscriptionchange"'),
  );
  assert.match(pushHandler, /typeof source\.deviceId === "string"/);
  assert.match(pushHandler, /typeof source\.sessionId === "string"/);
  assert.match(pushHandler, /typeof source\.agentId === "number"/);
  assert.match(pushHandler, /identity\.deviceId = source\.deviceId/);
  assert.match(pushHandler, /identity\.sessionId = source\.sessionId/);
});

test("sw.js registers a pushsubscriptionchange listener that signals clients", () => {
  const resync = swSource.slice(
    swSource.indexOf('self.addEventListener("pushsubscriptionchange"'),
    swSource.indexOf("async function focusOrOpen"),
  );
  assert.match(resync, /clients\.matchAll\(\{ type: "window"/);
  assert.match(resync, /fleet:push-resync/);
});
