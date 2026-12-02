// #89 acceptance 4 + 7 (SW share): structural and simulated service worker tests.
// The worker source is evaluated with stubbed CacheStorage/IndexedDB/Fetch —
// no browser, no Playwright.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { resolve, dirname } from "node:path";

const feDir = resolve(dirname(fileURLToPath(import.meta.url)), "../apps/fleet-web-fe");
const swSource = readFileSync(resolve(feDir, "public/sw.js"), "utf8");

test("sw.js structure: versioned cache, full icon precache, hard no-live-traffic rules", () => {
  assert.match(swSource, /fleet-web-shell-v1/);
  for (const color of [
    "green", "amber", "violet", "blue", "cyan", "teal",
    "rose", "pink", "orange", "indigo", "slate", "red",
  ])
    assert.ok(swSource.includes(`/icons/fleet-network-${color}.svg`), color);
  assert.ok(swSource.includes('"/offline.html"'));
  assert.ok(swSource.includes('"/manifest.webmanifest"'));
  assert.ok(swSource.includes("skipWaiting()"));
  assert.ok(swSource.includes("clients.claim()"));
  // Activate deletes only its own prefix.
  assert.match(swSource, /startsWith\(CACHE_PREFIX\)\s*&&\s*key !== CACHE_NAME/);
  // GET-only, never /api/, /v1/ or streaming traffic.
  assert.match(swSource, /method !== "GET"/);
  assert.match(swSource, /\/api\//);
  assert.match(swSource, /\/v1\//);
  // Navigation-only offline fallback with a timeout.
  assert.match(swSource, /request\.mode !== "navigate"/);
  assert.match(swSource, /destination !== "document"/);
  assert.ok(swSource.includes("NAVIGATION_TIMEOUT = 8000"));
  // Share target + notification handlers exist.
  assert.ok(swSource.includes("receiveShare"));
  assert.ok(swSource.includes('addEventListener("push"'));
  assert.ok(swSource.includes('addEventListener("notificationclick"'));
});

// ------------------------------------------------------------ simulation harness

type StoreOp =
  | { kind: "get"; id: string }
  | { kind: "put"; value: unknown }
  | { kind: "delete"; id: string }
  | { kind: "getAll" };

interface FakeDB {
  records: Map<string, { id: string; text: string; created: number }>;
  ops: StoreOp[];
}

function fakeShareSandbox(now = Date.now()) {
  const db: FakeDB = { records: new Map(), ops: [] };
  const indexedDB = {
    open: (_name: string, _version: number) => {
      const store = {
        get: (id: string) => (db.ops.push({ kind: "get", id }), makeReq(db.records.get(id))),
        getAll: () => (db.ops.push({ kind: "getAll" }), makeReq([...db.records.values()])),
        put: (value: { id: string; text: string; created: number }) =>
          (db.ops.push({ kind: "put", value }), db.records.set(value.id, value), makeReq(undefined)),
        delete: (id: string) =>
          (db.ops.push({ kind: "delete", id }), db.records.delete(id), makeReq(undefined)),
      };
      let transaction: Record<string, unknown>;
      const openRequest = {
        result: {
          createObjectStore: () => store,
          transaction: (_store: string, _mode: string) => {
            transaction = {
              objectStore: () => store,
              oncomplete: null as (() => void) | null,
              onerror: null as (() => void) | null,
              onabort: null as (() => void) | null,
            };
            // Transactions settle after the synchronous operation setup.
            setTimeout(() => {
              (transaction.oncomplete as (() => void) | undefined)?.();
            }, 0);
            return transaction;
          },
          close: () => {},
        },
        onupgradeneeded: null as ((ev?: unknown) => void) | null,
        onsuccess: null as ((ev?: unknown) => void) | null,
        onerror: null,
      };
      queueMicrotask(() => {
        openRequest.onupgradeneeded?.();
        openRequest.onsuccess?.();
      });
      return openRequest;
    },
  };
  const makeReq = (result: unknown) => {
    const req = { result, onerror: null };
    queueMicrotask(() => req.onsuccess?.());
    return req as unknown as { result: unknown; onsuccess?: () => void };
  };
  const redirects: string[] = [];
  const Response = {
    redirect: (url: URL, status: number) => {
      redirects.push(`${status} ${url.href}`);
      return { redirected: true, status };
    },
  };
  const caches = new Map<string, { put: (key: string, value: unknown) => Promise<void> }>();
  const events: Record<string, ((event: unknown) => void)[]> = {};
  const self = {
    location: { origin: "https://fleet.local" },
    registration: { showNotification: (title: string, options: unknown) => shown.push({ title, options }) },
    addEventListener: (type: string, fn: (event: unknown) => void) =>
      (events[type] ??= []).push(fn),
    __events: events,
  };
  const shown: { title: string; options: unknown }[] = [];
  const crypto = { randomUUID: () => "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee" };
  new Function(
    "self",
    "indexedDB",
    "caches",
    "crypto",
    "Response",
    "Date",
    "now",
    swSource,
  )(self, indexedDB, caches, crypto, Response, { now: () => now }, now);
  const dispatch = (type: string, event: unknown) => {
    for (const fn of events[type] ?? []) fn(event);
  };
  return { self, dispatch, db, redirects, shown };
}

function formDataRequest(fields: Record<string, string>) {
  return {
    method: "POST",
    url: "https://fleet.local/share-target",
    formData: async () => ({ get: (name: string) => fields[name] ?? null }),
  };
}

test("receiveShare: valid text stores a draft with UUID and redirects to /?share=<id>", async () => {
  const sandbox = fakeShareSandbox();
  const event = {
    request: formDataRequest({ title: "Title", text: "Hello fleet", url: "https://x.example/a" }),
  };
  sandbox.dispatch("fetch", { request: event.request, respondWith: (p: Promise<unknown>) => p });
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(sandbox.redirects.length, 1);
  assert.match(sandbox.redirects[0], /^303 https:\/\/fleet\.local\/\?share=[a-f0-9-]{36}$/);
  const stored = [...sandbox.db.records.values()][0];
  assert.equal(stored.text, "Title\n\nHello fleet\n\nhttps://x.example/a");
});

test("receiveShare: empty and too-large text redirect to error codes without storing", async () => {
  const sandbox = fakeShareSandbox();
  sandbox.dispatch("fetch", {
    request: formDataRequest({ text: "" }),
    respondWith: (p: Promise<unknown>) => p,
  });
  await new Promise((r) => setTimeout(r, 30));
  assert.deepEqual(sandbox.redirects, ["303 https://fleet.local/?share-error=empty"]);
  const large = "x".repeat(65537);
  sandbox.dispatch("fetch", {
    request: formDataRequest({ text: large }),
    respondWith: (p: Promise<unknown>) => p,
  });
  await new Promise((r) => setTimeout(r, 30));
  assert.deepEqual(sandbox.redirects[1], "303 https://fleet.local/?share-error=too-large");
  assert.equal(sandbox.db.records.size, 0);
});

test("share drafts have a 24h TTL: stale entries are pruned on the next share", async () => {
  const staleTime = Date.now() - 25 * 60 * 60 * 1000;
  const sandbox = fakeShareSandbox(Date.now());
  sandbox.db.records.set("stale", { id: "stale", text: "old", created: staleTime });
  sandbox.dispatch("fetch", {
    request: formDataRequest({ text: "fresh" }),
    respondWith: (p: Promise<unknown>) => p,
  });
  await new Promise((r) => setTimeout(r, 30));
  assert.ok(!sandbox.db.records.has("stale"), "stale draft pruned");
  assert.equal(sandbox.db.records.size, 1, "fresh draft kept");
});

test("share-read message: returns the draft and deletes it (one-shot drain)", async () => {
  const sandbox = fakeShareSandbox();
  sandbox.db.records.set("aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee", { id: "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee", text: "hi", created: Date.now() });
  const created = sandbox.db.records.get("aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee")?.created;
  const posted: unknown[] = [];
  const port = { postMessage: (data: unknown) => posted.push(data), close: () => {} };
  const event = {
    data: { type: "fleet:share-read", id: "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee" },
    ports: [port],
    source: { url: "https://fleet.local/?share=aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee" },
    waitUntil: (p: Promise<unknown>) => p,
  };
  sandbox.dispatch("message", event);
  await new Promise((r) => setTimeout(r, 30));
  assert.deepEqual(posted[0], { share: { id: "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee", text: "hi", created } });
  assert.ok(!sandbox.db.records.has("aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee"), "draft deleted after read");
  // Unknown id → null share.
  const posted2: unknown[] = [];
  sandbox.dispatch("message", {
    data: { type: "fleet:share-read", id: "00000000-0000-0000-0000-000000000000" },
    ports: [{ postMessage: (d: unknown) => posted2.push(d), close: () => {} }],
    source: { url: "https://fleet.local/" },
    waitUntil: (p: Promise<unknown>) => p,
  });
  await new Promise((r) => setTimeout(r, 30));
  assert.deepEqual(posted2[0], { share: null });
});

test("message handler rejects cross-origin sources and malformed ids", async () => {
  const sandbox = fakeShareSandbox();
  sandbox.db.records.set("aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee", { id: "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee", text: "hi", created: Date.now() });
  const posted: { error?: string; share?: unknown }[] = [];
  sandbox.dispatch("message", {
    data: { type: "fleet:share-read", id: "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee" },
    ports: [{ postMessage: (d: unknown) => posted.push(d), close: () => {} }],
    source: { url: "https://evil.example/" },
    waitUntil: (p: Promise<unknown>) => p,
  });
  await new Promise((r) => setTimeout(r, 30));
  assert.ok(posted[0].error, "cross-origin read rejected");
  assert.ok(sandbox.db.records.has("aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee"), "draft untouched");
  const posted2: { error?: string }[] = [];
  sandbox.dispatch("message", {
    data: { type: "fleet:share-read", id: "../etc/passwd" },
    ports: [{ postMessage: (d: unknown) => posted2.push(d), close: () => {} }],
    source: { url: "https://fleet.local/" },
    waitUntil: (p: Promise<unknown>) => p,
  });
  await new Promise((r) => setTimeout(r, 30));
  assert.ok(posted2[0].error, "malformed id rejected");
});

test("notificationclick / focusOrOpen routes by focusing an existing client", async () => {
  const source = `${swSource}\nself.__testFocus = focusOrOpen;`;
  const focused: string[] = [];
  const navigated: string[] = [];
  const opened: string[] = [];
  const events: Record<string, ((event: unknown) => void)[]> = {};
  let matchAllCalled = 0;
  const clients = {
    matchAll: async () => {
      matchAllCalled++;
      return [{ focus: async () => focused.push("c"), url: "https://fleet.local/?share=other", navigate: async (url: string) => { navigated.push(url); return { focus: async () => focused.push("n") }; } }];
    },
    openWindow: (url: string) => {
      opened.push(url);
    },
  };
  const selfStub = {
    location: { origin: "https://fleet.local" },
    registration: {},
    clients,
    addEventListener: (type: string, fn: (event: unknown) => void) => (events[type] ??= []).push(fn),
  };
  new Function("self", "clients", "indexedDB", "caches", "crypto", "Response", source)(
    selfStub, clients, undefined, new Map(), { randomUUID: () => "x" }, Response,
  );
  assert.ok(events.notificationclick, "notificationclick handler registered");
  const focus = (selfStub as unknown as { __testFocus: (url: string) => Promise<void> }).__testFocus;
  await focus("https://fleet.local/?share=x");
  assert.equal(focused.length, 2, "focused client + navigated result");
  assert.deepEqual(navigated, ["https://fleet.local/?share=x"]);
  assert.equal(opened.length, 0, "no new window when a client exists");
  // No client: openWindow fallback.
  (clients as { matchAll: () => Promise<unknown[]> }).matchAll = async () => {
    matchAllCalled++;
    return [];
  };
  await focus("https://fleet.local/");
  assert.deepEqual(opened, ["https://fleet.local/"]);
  // Invalid URL: notificationclick ignores it.
  await new Promise<void>((resolve) => {
    const done = () => resolve();
    events.notificationclick![0]({
      notification: { close: () => {}, data: undefined },
      waitUntil: (p: Promise<unknown>) => p.then(done, done),
    });
  });
  assert.equal(focused.length, 2, "no focus for missing data");
});

test("push: valid payloads show a notification, malformed ones never crash", async () => {
  const sandbox = fakeShareSandbox();
  const show = (data: { json: () => unknown } | null) =>
    new Promise<void>((resolve) => {
      let settled = false;
      const done = () => {
        if (!settled) {
          settled = true;
          resolve();
        }
      };
      sandbox.dispatch("push", {
        data,
        waitUntil: (p: Promise<unknown>) => p.then(done, done),
      });
      setTimeout(done, 50);
    });
  await show({ json: () => ({ title: "Run finished", body: "3 tools", url: "/" }) });
  assert.equal(sandbox.shown.length, 1);
  assert.equal(sandbox.shown[0].title, "Run finished");
  await show({ json: () => ({ nope: true }) });
  await show(null);
  assert.equal(sandbox.shown.length, 1, "invalid payloads do not notify");
});
