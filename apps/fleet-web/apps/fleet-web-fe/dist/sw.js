// Fleet web shell service worker (#89). Ported from the meall PWA stack:
// versioned cache name, static-only precache, skipWaiting + clients.claim,
// activate deletes only its own prefix, GET-only same-origin interception,
// never touches /api/, /v1/, SSE or auth responses, offline.html navigation
// fallback, and an IndexedDB share-target draft store.
//
// Build placeholders (rewritten by the vite pwa plugin in vite.config.ts):
//   "fleet-web-shell-v1" + __FLEET_BUILD__  → versioned cache name per build
//   /*__FLEET_PRECACHE__*/[]                → build-generated hashed asset list
const CACHE_PREFIX = "fleet-web-shell-v1";
<<<<<<< HEAD
const BUILD_ID = /*__FLEET_BUILD__*/ "9e4bbdf392be";
=======
const BUILD_ID = /*__FLEET_BUILD__*/ "6513e7c4f3b5";
>>>>>>> origin/main
const CACHE_NAME = BUILD_ID ? `${CACHE_PREFIX}-${BUILD_ID}` : CACHE_PREFIX;

const STATIC_PRECACHE = [
  "/",
  "/index.html",
  "/offline.html",
  "/manifest.webmanifest",
  "/icons/fleet-network.svg",
  "/icons/fleet-network-green.svg",
  "/icons/fleet-network-amber.svg",
  "/icons/fleet-network-violet.svg",
  "/icons/fleet-network-blue.svg",
  "/icons/fleet-network-cyan.svg",
  "/icons/fleet-network-teal.svg",
  "/icons/fleet-network-rose.svg",
  "/icons/fleet-network-pink.svg",
  "/icons/fleet-network-orange.svg",
  "/icons/fleet-network-indigo.svg",
  "/icons/fleet-network-slate.svg",
  "/icons/fleet-network-red.svg",
  "/pwa/fleet-icon-192.png",
  "/pwa/fleet-icon-512.png",
  "/pwa/fleet-icon-maskable-192.png",
  "/pwa/fleet-icon-maskable-512.png",
];
<<<<<<< HEAD
const PRECACHE = STATIC_PRECACHE.concat(["/assets/index-BIBuG0l8.js","/assets/index-Bdm0A1Ln.css"]);
=======
const PRECACHE = STATIC_PRECACHE.concat(["/assets/index-DHEJpyTp.js","/assets/index-DTXBvfvG.css"]);
>>>>>>> origin/main

const OFFLINE_PAGE = "/offline.html";
const NAVIGATION_TIMEOUT = 8000;
const SHARE_TTL = 24 * 60 * 60 * 1000;

// Live traffic must always hit the network; the worker never sees it.
const NEVER_INTERCEPT = (url) =>
  url.pathname.startsWith("/api/") ||
  url.pathname.startsWith("/v1/") ||
  url.pathname.endsWith(".sse") ||
  url.searchParams.has("stream");

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE_NAME);
      await Promise.all(
        PRECACHE.map((asset) =>
          cache.add(new Request(asset, { cache: "reload" })).catch(() => {
            /* a missing optional asset must not fail the install */
          }),
        ),
      );
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter((key) => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME)
          .map((key) => caches.delete(key)),
      );
      await self.clients.claim();
    })(),
  );
});

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;
  if (event.request.method === "POST" && url.pathname === "/share-target") {
    event.respondWith(receiveShare(event.request));
    return;
  }
  if (event.request.method !== "GET" || NEVER_INTERCEPT(url)) return;
  // Precached statics: cache-first, refreshed in the background.
  if (PRECACHE.includes(url.pathname)) {
    event.respondWith(
      (async () => {
        const cache = await caches.open(CACHE_NAME);
        const cached = await cache.match(url.pathname);
        if (cached) {
          fetch(event.request)
            .then((response) => response.ok && cache.put(url.pathname, response.clone()))
            .catch(() => {});
          return cached;
        }
        const response = await fetch(event.request);
        if (response.ok) await cache.put(url.pathname, response.clone());
        return response;
      })(),
    );
    return;
  }
  // Hashed build assets: cache-first with a network fill.
  if (url.pathname.startsWith("/assets/")) {
    event.respondWith(
      (async () => {
        const cache = await caches.open(CACHE_NAME);
        const cached = await cache.match(url.pathname);
        if (cached) return cached;
        const response = await fetch(event.request);
        if (response.ok) await cache.put(url.pathname, response.clone());
        return response;
      })(),
    );
    return;
  }
  // Only top-level document navigations get the friendly offline fallback;
  // downloads and API requests must never receive HTML pretending to be data.
  if (event.request.mode !== "navigate" || event.request.destination !== "document") return;
  event.respondWith(
    (async () => {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), NAVIGATION_TIMEOUT);
      try {
        const response = await fetch(event.request, { signal: controller.signal });
        if (response.status < 500) return response;
      } catch {
        /* offline, host asleep, disconnected VPN, or timeout */
      } finally {
        clearTimeout(timeout);
      }
      const cache = await caches.open(CACHE_NAME);
      return (
        (await cache.match(OFFLINE_PAGE)) ||
        new Response("Cannot reach Fleet. Reconnect and retry.", {
          status: 503,
          headers: { "Content-Type": "text/plain; charset=utf-8" },
        })
      );
    })(),
  );
});

// ------------------------------------------------------------- share target (#89 item 5)

// Shared text is an explicit temporary local draft, never an API/UI cache.
async function shareStore(operation) {
  const database = await new Promise((resolve, reject) => {
    const request = indexedDB.open("fleet-share-drafts", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("shares", { keyPath: "id" });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    return await new Promise((resolve, reject) => {
      const transaction = database.transaction("shares", "readwrite");
      const request = operation(transaction.objectStore("shares"));
      transaction.oncomplete = () => resolve(request.result);
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    });
  } finally {
    database.close();
  }
}

async function pruneShares() {
  const items = await shareStore((store) => store.getAll());
  for (const item of items)
    if (Date.now() - item.created > SHARE_TTL) await shareStore((store) => store.delete(item.id));
}

async function receiveShare(request) {
  const redirect = (query) =>
    Response.redirect(new URL(query, self.location.origin), 303);
  try {
    const form = await request.formData();
    const text = ["title", "text", "url"]
      .map((name) => String(form.get(name) || "").trim())
      .filter(Boolean)
      .join("\n\n");
    if (text.length > 65536) return redirect("/?share-error=too-large");
    if (!text) return redirect("/?share-error=empty");
    await pruneShares();
    const id = crypto.randomUUID();
    await shareStore((store) => store.put({ id, text, created: Date.now() }));
    return redirect(`/?share=${id}`);
  } catch {
    return redirect("/?share-error=storage");
  }
}

// The page drains the draft over a MessageChannel, then deletes it.
self.addEventListener("message", (event) => {
  if (!event.ports[0]) return;
  if (event.data?.type === "fleet:share-read") {
    event.waitUntil(
      (async () => {
        try {
          if (
            !event.source?.url ||
            new URL(event.source.url).origin !== self.location.origin
          )
            throw Error("Invalid share source");
          const id = String(event.data.id || "");
          if (!/^[a-f0-9-]{16,80}$/i.test(id)) throw Error("Invalid share id");
          await pruneShares();
          const share = await shareStore((store) => store.get(id));
          await shareStore((store) => store.delete(id));
          event.ports[0].postMessage({ share: share || null });
        } catch (e) {
          event.ports[0].postMessage({ error: e?.message || "Could not read the share." });
        }
      })(),
    );
  }
});

// ------------------------------------------------------------- notifications (#89 item 7)

// Client substrate only this issue: show a payload if a backend source ever
// posts one, and route clicks by focusing an existing client (meall pattern).
self.addEventListener("push", (event) => {
  event.waitUntil(
    (async () => {
      let payload;
      try {
        payload = event.data?.json();
      } catch {
        payload = null;
      }
      if (!payload || typeof payload.title !== "string") return;
      let url = "/";
      try {
        const candidate = new URL(payload.url || "/", self.location.origin);
        if (candidate.origin === self.location.origin && candidate.pathname === "/")
          url = candidate.href;
      } catch {
        return;
      }
      await self.registration.showNotification(payload.title.slice(0, 160), {
        body: String(payload.body || "").slice(0, 240),
        icon: "/pwa/fleet-icon-192.png",
        badge: "/pwa/fleet-icon-maskable-192.png",
        tag: String(payload.tag || "fleet").slice(0, 100),
        // #95 Deep-link: preserve the hub payload's conversation identity so
        // notificationclick can route to the exact conversation. Only known
        // identity fields are forwarded, with the hub's types enforced.
        data: (() => {
          const source = payload.data && typeof payload.data === "object" ? payload.data : {};
          const identity = { url };
          if (typeof source.deviceId === "string") identity.deviceId = source.deviceId;
          if (typeof source.sessionId === "string") identity.sessionId = source.sessionId;
          if (typeof source.agentId === "number") identity.agentId = source.agentId;
          if (source.kind === "turn" || source.kind === "job" || source.kind === "input")
            identity.kind = source.kind;
          return identity;
        })(),
      });
    })(),
  );
});

// Re-sync (#95): the browser may rotate the push subscription at any time
// (pushsubscriptionchange). Re-registering needs permission state and the
// operator credential, which only exist in a window context, so the SW just
// signals every connected client to re-run its subscribe flow.
self.addEventListener("pushsubscriptionchange", (event) => {
  event.waitUntil(
    (async () => {
      const clients = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      for (const client of clients) client.postMessage({ type: "fleet:push-resync" });
    })(),
  );
});

async function focusOrOpen(url) {
  const existing = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
  if (existing.length) {
    const client = existing[0];
    await client.focus();
    if ("navigate" in client && client.url !== url) {
      try {
        const navigated = await client.navigate(url);
        await navigated?.focus();
      } catch {
        /* focus is enough */
      }
    }
  } else await self.clients.openWindow(url);
}

self.addEventListener("notificationclick", (event) => {
  event.waitUntil(
    (async () => {
      event.notification.close();
      const url = event.notification.data?.url || "/";
      const data = event.notification.data;
      try {
        new URL(url, self.location.origin);
      } catch {
        return;
      }
      await focusOrOpen(new URL(url, self.location.origin).href);
      // Deep-link (#95): hand the conversation identity to the focused client.
      if (data && typeof data.deviceId === "string" && typeof data.sessionId === "string" && typeof data.agentId === "number") {
        const clients = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
        for (const client of clients)
          client.postMessage({
            type: "fleet:push-open",
            deviceId: data.deviceId,
            sessionId: data.sessionId,
            agentId: data.agentId,
          });
      }
    })(),
  );
});
