// Issue #121 operator design round: splash-style boot overlay, PWA cached
// device data + connectivity popover, and the polished offline shell.
// Non-browser tests only: production-function tests on the store/cache modules
// plus a Vue host renderer (no DOM, no browser, no rendered-geometry claims).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { parse, compileScript } from "@vue/compiler-sfc";
import ts from "typescript";
import * as Vue from "vue";

const require_ = createRequire(import.meta.url);
const FE = new URL("../apps/fleet-web-fe/", import.meta.url);
const read = (f: string) => readFileSync(new URL(f, FE), "utf8");
/** Resolve the frontend's `@sdk/*` path alias to the real SDK sources. */
const sdkRequire = (id: string) =>
  require_(new URL(`../../fleet-sdk/src/${id.slice("@sdk/".length).replace(/\.js$/, "")}.js`, import.meta.url).href);

// ---------------------------------------------------------------- Vue host renderer (issue121States pattern)

function node(type = "", text = ""): any {
  return Vue.markRaw({ type, text, children: [], props: {}, style: {}, parent: null });
}
const renderer = Vue.createRenderer<any, any>({
  createElement: node, createText: (t) => node("#text", t), createComment: (t) => node("#comment", t),
  setText: (n, t) => { n.text = t; }, setElementText: (n, t) => { n.text = t; n.children = []; },
  parentNode: (n) => n.parent, nextSibling: (n) => n.parent?.children[n.parent.children.indexOf(n) + 1],
  patchProp: (n, k, _p, v) => { n.props[k] = v; },
  insert(n, p, a) { const old = n.parent; if (old) { const i = old.children.indexOf(n); if (i >= 0) old.children.splice(i, 1); } n.parent = p; const i = a && a !== n && p.children.includes(a) ? p.children.indexOf(a) : p.children.length; p.children.splice(i, 0, n); },
  remove(n) { const old = n.parent; if (old) { const i = old.children.indexOf(n); if (i >= 0) old.children.splice(i, 1); } n.parent = null; },
});
const storeMocks = new Map<string, Record<string, unknown>>();
function compileVue(relPath: string, mocks: Record<string, unknown> = {}) {
  const source = read(relPath.startsWith("src/") ? relPath : `src/${relPath}`);
  const { descriptor } = parse(source);
  const compiled = compileScript(descriptor, { id: "test", inlineTemplate: true, templateOptions: { compilerOptions: { hoistStatic: false } } });
  const code = ts.transpileModule(compiled.content, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const exports: any = {};
  const resolveId = (id: string) => {
    if (!id.startsWith(".")) return id;
    if (id.startsWith("./")) return new URL(id.replace("./", "components/"), srcDir).href;
    return new URL(id.replace(/^\.\.\//, ""), srcDir).href;
  };
  const srcDir = new URL("src/", FE);
  const req = (id: string) => {
    if (id in mocks) return mocks[id];
    if (id.endsWith("client/store") || id === "./store" || id === "../client/store") return storeMocks.get(relPath) ?? {};
    if (id.startsWith("@sdk/")) return sdkRequire(id);
    const resolved = resolveId(id);
    if (resolved.endsWith(".vue")) return compileVue(resolved.replace(/^.*fleet-web-fe\//, ""), mocks);
    if (resolved.endsWith(".ts")) return loadTs(resolved.replace(/^.*fleet-web-fe\//, "src/"), mocks);
    return require_(resolved);
  };
  new Function("require", "exports", code)(req, exports);
  return exports.default;
}
function loadTs(relPath: string, mocks: Record<string, unknown> = {}) {
  const source = read(relPath);
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const exports: any = {};
  const baseDir = new URL(relPath.replace(/[^/]+$/, ""), FE);
  const req = (id: string) => {
    if (id in mocks) return mocks[id];
    if (id.startsWith("@sdk/")) return sdkRequire(id);
    if (id.startsWith(".")) {
      const resolved = new URL(id.replace(/\.js$/, ".ts"), baseDir).href;
      if (resolved.endsWith(".ts")) return loadTs(resolved.slice(resolved.indexOf("fleet-web-fe/") + "fleet-web-fe/".length), mocks);
      return require_(resolved);
    }
    return require_(id);
  };
  new Function("require", "exports", code)(req, exports);
  return exports;
}
function mount(component: any, props: any = {}) { const root = node("root"); const app = renderer.createApp(component, props); app.mount(root); return { root, app }; }
function all(n: any): any[] { return [n, ...n.children.flatMap(all)]; }
const text = (n: any): string => (n.type === "#comment" ? "" : n.text) + n.children.map(text).join("");
const hasClass = (n: any, c: string) => typeof n.props.class === "string" && n.props.class.split(/\s+/).includes(c);
const find = (n: any, p: (x: any) => boolean): any => all(n).find(p);

const LucideStub: any = new Proxy(function LucideStub() {}, {
  get: (_t, key) => (key === "__esModule" ? false : IconStub),
});
function IconStub(_props: unknown): any {
  return null;
}

// ---------------------------------------------------------------- network cache module

const fakeStorage = () => {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
    _map: map,
  };
};

test("#121 design round: the network cache persists and restores the last snapshot", () => {
  const { saveNetworkCache, readNetworkCache } = loadTs("src/pwa/network-cache.ts");
  const storage = fakeStorage();
  const devices = [{ id: "d1", name: "D1", status: "online", url: "" }];
  assert.equal(readNetworkCache(storage), undefined, "empty storage: no cache");
  saveNetworkCache(devices as any, "fleet-network.yaml", storage);
  const restored = readNetworkCache(storage);
  assert.ok(restored, "the snapshot round-trips");
  assert.equal(restored!.devices.length, 1);
  assert.equal(restored!.devices[0].id, "d1");
  assert.equal(restored!.configFile, "fleet-network.yaml");
  assert.equal(typeof restored!.savedAt, "number");
  storage._map.set("fleet.network-cache", "{not json");
  assert.equal(readNetworkCache(storage), undefined, "corrupt cache behaves like no cache");
  storage._map.set("fleet.network-cache", JSON.stringify({ v: 999, devices }));
  assert.equal(readNetworkCache(storage), undefined, "unknown version is ignored");
  storage._map.set("fleet.network-cache", JSON.stringify({ v: 1, devices: [null] }));
  assert.equal(readNetworkCache(storage), undefined, "malformed entries are ignored");
});

// ---------------------------------------------------------------- boot copy + popover copy

test("#121 design round: the boot overlay copy is gone; the popover keeps its own copy", () => {
  // Operator round 2: the boot overlay is the mark only — it has no copy left,
  // while the connectivity popover keeps its distinct calm copy.
  const { connectivityPopoverCopy } = loadTs("src/pwa/offline-banner.ts");
  const overlaySource = read("src/components/BootOverlay.vue");
  assert.ok(!overlaySource.includes("bootOverlayCopy"), "the overlay no longer renders copy");
  const pop = connectivityPopoverCopy();
  assert.match(pop.title, /Connection lost — reconnecting/);
  assert.match(pop.note, /saved connection/, "the popover names the cached-data fallback");
  // Copy differentiation stays: shell vs popover vs banner never share one string.
  const { connectionLostCopy, offlineBannerText } = loadTs("src/pwa/offline-banner.ts");
  assert.notEqual(pop.title, connectionLostCopy(false).title);
  assert.ok(pop.note.includes("saved connection") && !pop.title.includes("saved shell"));
  assert.notEqual(offlineBannerText(false), pop.title);
});

// ---------------------------------------------------------------- store: boot gate + cache hydration

function loadStore(hubOverrides: Record<string, unknown> = {}, cacheOverride?: Record<string, unknown>) {
  const noop = () => {};
  (globalThis as any).window ??= { matchMedia: () => ({ matches: false, addEventListener: noop }) };
  (globalThis as any).document ??= { hidden: false, addEventListener: noop, querySelector: () => null, hasFocus: () => false };
  (globalThis as any).navigator ??= { userAgent: "node" };
  const networkFns: ((d: unknown[]) => void)[] = [];
  const stateFns: ((s: string) => void)[] = [];
  const fakeStream: Record<string, unknown> = {
    route: (_slot: string, _fn: unknown) => () => {},
    set: () => {},

    state: "connecting",
    onNetwork: (fn: (d: unknown[]) => void) => (networkFns.push(fn), () => void 0),
    onState: (fn: (s: string) => void) => (stateFns.push(fn), () => void 0),
    setInstallIdResolver: () => {},
    refreshInstallId: async () => {},
    start: () => {},
    stop: () => {},
    presence: () => {},
    reportHidden: () => {},
    reportVisible: () => {},
    noteVisible: () => {},
    reportUnload: () => {},
  };
  const cache: Record<string, unknown> = cacheOverride ?? {
    readNetworkCache: () => undefined,
    saveNetworkCache: () => {},
  };
  const store = loadTs("src/client/store.ts", {
    "./stream": { HubStream: function () { return fakeStream; } },
    "./hub": {
      hub: { uiSet: async () => {}, uiGet: async () => undefined, network: async () => ({ devices: [], configFile: "" }), ...hubOverrides },
      // A real client stub: agentHandle/sessionHandle computeds call
      // client.agent()/client.session() from the store's selection watcher, so
      // a bare {} client would throw in the scheduler (latent flake).
      deviceClient: () => ({
        agent: () => ({ get: async () => ({}) }),
        session: () => ({}),
      }),
      message: (e: unknown) => String(e),
    },
    "../pwa/network-cache": cache,
    "../pwa/notifications": { autoSubscribePushThread: async () => {}, currentPushSubscriptionId: async () => undefined, onPushSubscriptionChange: () => {}, resolvePushCredential: async () => "" },
    "./composables": {
      useNetwork: () => ({ devices: Vue.ref([]), tree: Vue.ref([]), model: { devices: [], apply: (f: any) => void (fakeApplied = f) } }),
      useSession: () => ({ state: Vue.ref({ agents: [], tasks: [] }), status: Vue.ref("idle"), fault: Vue.ref("") }),
      useAgent: () => ({ state: Vue.ref({ ready: false, items: [], running: false, docs: {} }), status: Vue.ref("idle"), fault: Vue.ref(""), version: Vue.ref(0), reconnect: () => {} }),
      useDevice: () => ({ sharedState: Vue.ref(), activity: Vue.ref([]), status: Vue.ref("idle") }),
      AGENT_DOCS: [], agentSub: () => "", sessionSub: () => "", deviceSub: () => "",
    },
  });
  let fakeApplied: unknown;
  return { store, networkFns, stateFns, networkFnsCount: networkFns.length, cache, applied: () => fakeApplied };
}

const devices = [
  { id: "d1", name: "D1", status: "online", url: "", tree: { sessions: [{ id: "s1", agents: [{ id: 7, kind: "root" }] }] } },
];

test("#121 design round: the boot overlay is up while nothing is loaded, and yields to fresh data or the offline shell", async () => {
  // Waiting: no boot result, no frame, stream connecting.
  const fresh = loadStore({ network: async () => ({ devices, configFile: "fleet-network.yaml" }) });
  assert.equal(fresh.store.bootReady.value, false, "first UI load sits under the overlay");
  assert.equal(fresh.store.dataFallbackAvailable.value, false, "nothing cached yet");
  // Fresh data arrives at boot: the overlay goes.
  await fresh.store.boot();
  assert.equal(fresh.store.bootReady.value, true, "fresh data at boot dismisses the overlay");
  fresh.store.ui.error = "";

  // Nothing at all available: the offline shell takes over and the overlay yields to it.
  const shell = loadStore({ network: async () => { throw new Error("unreachable"); } });
  assert.equal(shell.store.bootReady.value, false, "still waiting while the stream connects");
  await shell.store.boot();  for (const fn of shell.stateFns) fn("offline");
  assert.equal(shell.store.hubOffline.value, true, "the unreachable gate models offline");
  assert.equal(shell.store.bootReady.value, true, "the overlay yields to the offline shell");
  assert.equal(shell.store.ui.error.length > 0, true, "the boot failure is surfaced when nothing can be shown");
});

test("#121 design round: an offline boot hydrates cached device data instead of the empty shell", async () => {
  const saved: unknown[][] = [];
  const hydrated = loadStore(
    { network: async () => { throw new Error("unreachable"); } },
    {
      readNetworkCache: () => ({ v: 1, savedAt: 1, configFile: "fleet-network.yaml", devices }),
      saveNetworkCache: (...a: unknown[]) => saved.push(a),
    },
  );
  await hydrated.store.boot();
  assert.equal(hydrated.store.bootReady.value, true, "cached data counts as first load — the overlay goes");
  assert.equal(hydrated.store.dataFallbackAvailable.value, true, "the workspace can render from cached data");
  assert.equal(hydrated.store.ui.error, "", "no raw error banner on top of the cached fallback");
  assert.ok(hydrated.applied(), "the cached snapshot was applied to the network model");
  assert.equal(hydrated.store.configFile.value, "fleet-network.yaml");
  assert.ok(hydrated.store.selected.value, "selection recovered from the cached snapshot");
  assert.equal(saved.length, 0, "the cache is not overwritten while offline");
});

test("#121 design round: a live session keeps the cached fallback fresh, and it survives the stream dying", async () => {
  const saved: unknown[][] = [];
  const s = loadStore(
    { network: async () => ({ devices, configFile: "" }) },
    { readNetworkCache: () => undefined, saveNetworkCache: (...a: unknown[]) => saved.push(a) },
  );
  await s.store.boot();
  // First live network frame arrives.
  for (const fn of s.networkFns) fn(devices);
  for (const fn of s.stateFns) fn("live");
  assert.equal(s.store.networkReady.value, true);
  assert.ok(saved.length >= 1, "the snapshot is persisted for the next offline boot");
  // The hub dies mid-session: cached/live data remains available to show.
  for (const fn of s.stateFns) fn("offline");
  assert.equal(s.store.hubOffline.value, true);
  assert.equal(s.store.dataFallbackAvailable.value, true, "last-rendered data is a valid fallback — popover, not shell");
  assert.equal(s.store.bootReady.value, true);
});

// ---------------------------------------------------------------- BootOverlay component

// Synchronous on purpose: an `await` here would let the reactivity scheduler
// flush between mount and the first-paint assertions.
function mountBootOverlay(bootRef?: { value: boolean }) {
  const boot = bootRef ?? Vue.ref(false);
  (globalThis as any).requestAnimationFrame ??= (cb: (t: number) => void) => cb(0);
  const C = compileVue("src/components/BootOverlay.vue", {
    "../client/store": { bootReady: boot },
    "../design/appIcon": {
      SPLASH_BACKGROUND: "#101613",
      appThemeColor: Vue.ref("#101613"),
      appResolvedLight: Vue.ref(false),
    },
  });
  const root = node("root");
  const exited: number[] = [];
  const app = renderer.createApp({
    setup() {
      return () => Vue.h(C, { onExited: () => void exited.push(1) });
    },
  });
  app.mount(root);
  return { root, app, boot, exited };
}

async function wait(ms = 5) {
  await new Promise((r) => setTimeout(r, ms));
}

test("#121 design round: the boot overlay is the splash mark only — no text, buttons or ellipsis", async () => {
  const { root, app } = mountBootOverlay();
  const overlay = find(root, (n) => hasClass(n, "boot-overlay"));
  assert.ok(overlay, "full-screen overlay renders");
  assert.equal(overlay.props.role, "status", "announced politely, not as an alert");
  // Mark only: no eyebrow, title, paragraph copy, typing dots or actions.
  assert.ok(!all(overlay).some((n) => hasClass(n, "eyebrow") || hasClass(n, "boot-title") || hasClass(n, "typing")),
    "no eyebrow, title or ellipsis — the mark is the whole screen");
  assert.ok(!all(overlay).some((n) => n.type === "button"), "no actions while loading");
  const marks = all(overlay).filter((n) => hasClass(n, "boot-mark"));
  assert.equal(marks.length, 1, "exactly one fleet mark");
  assert.equal(marks[0].props.viewBox, "0 0 64 64", "the PWA splash mark geometry");
  // The splash-green layer keeps the real icon colors, and the accent layer
  // starts hidden so first paint matches the installed splash 1:1.
  assert.ok(all(marks[0]).some((n) => hasClass(n, "mark-green")), "the splash-green mark renders in color");
  const accent = all(marks[0]).find((n) => hasClass(n, "mark-accent"));
  assert.ok(accent, "a themed accent layer exists for the color fade");
  assert.ok(!hasClass(accent, "visible"), "first paint is the splash green, not the theme accent");
  // The background matches the PWA splash (theme-aware, e.g. dark #101613).
  assert.ok(/background/.test(JSON.stringify(overlay.props.style ?? overlay.props["style"] ?? {})),
    "the overlay paints its own splash background color");
  // Minimal but correct a11y: a visually hidden status label.
  const label = all(overlay).find((n) => hasClass(n, "boot-overlay-label"));
  assert.ok(label && text(label).length > 0, "the visually-hidden status label exists");
  // After the first frame the accent layer fades in over the green mark.
  await wait();
  const accentAfter = all(marks[0]).find((n) => hasClass(n, "mark-accent"));
  assert.ok(hasClass(accentAfter, "visible"), "the mark color-fades from splash green into the theme accent");
  // Not-yet-configured guidance must not leak into a loading screen.
  assert.ok(!all(overlay).some((n) => String(n.type).includes("img")), "no remote icon asset: the mark is inline SVG");
  app.unmount();
});

test("#121 design round: the boot overlay fades out smoothly once bootReady fires", async () => {
  const boot = Vue.ref(false);
  const { root, app, exited } = mountBootOverlay(boot);
  const overlay = find(root, (n) => hasClass(n, "boot-overlay"));
  assert.ok(!hasClass(overlay, "fading"), "still solid while booting");
  boot.value = true;
  // #129: the fade only starts after the >=1s minimum-visibility beat from
  // first paint, so the overlay is still solid right after bootReady fires.
  await wait(5);
  assert.ok(!hasClass(overlay, "fading"), "the fade waits out the minimum-visibility beat");
  await wait(1200);
  assert.ok(hasClass(overlay, "fading"), "bootReady starts the fade-out after the 1s beat");
  await wait(600);
  assert.ok(exited.length, "the overlay reports `exited` so App can unmount it after the fade");
  app.unmount();
});

test("#121 design round: App.vue gates the boot overlay on the store signal with a fade-out handoff", () => {
  const app = read("src/App.vue");
  assert.match(app, /<BootOverlay v-if="bootOverlayVisible" @exited="bootOverlayVisible = false" \/>/,
    "the overlay covers the first load and unmounts only after its fade-out");
  assert.match(app, /const bootOverlayVisible = ref\(true\)/);
  assert.match(app, /import BootOverlay from "\.\/components\/BootOverlay\.vue"/);
  const overlay = read("src/components/BootOverlay.vue");
  assert.match(overlay, /role="status"/, "announced politely, not as an alert");
  assert.match(overlay, /boot-fleet-node/, "the mark reuses the splash gradient geometry");
  assert.match(overlay, /transition: opacity/, "fade-out is a CSS opacity transition");
  const store = read("src/client/store.ts");
  assert.match(store, /firstContentLoaded\.value = true/, "boot success marks the first fresh load");
  assert.match(store, /bootReady = computed\(\(\) => firstContentLoaded\.value \|\| hubOffline\.value\)/,
    "the overlay yields to the offline shell when nothing is available");
  assert.match(store, /export const dataFallbackAvailable = computed\(/,
    "cached-data fallback is a store-level signal the shell and popover gate on");
});

// ---------------------------------------------------------------- ConnectivityPopover component

function mountPopover(retry?: () => void) {
  const C = compileVue("src/components/ConnectivityPopover.vue", {
    "@lucide/vue": LucideStub,
    "../pwa/offline-banner": loadTs("src/pwa/offline-banner.ts"),
  });
  return mount(C, retry ? { retry } : {});
}

test("#121 design round: the connectivity popover is a calm reconnect status with ellipsis and Retry", () => {
  const retries: number[] = [];
  const { root, app } = mountPopover(() => retries.push(1));
  const pop = find(root, (n) => hasClass(n, "connectivity-popover"));
  assert.ok(pop, "the popover renders");
  assert.equal(pop.props.role, "status", "announced politely, not a bare red error alert");
  assert.match(text(pop), /Connection lost — reconnecting/);
  assert.match(text(pop), /last saved connection/, "the popover says data is shown from cache");
  assert.ok(all(pop).some((n) => hasClass(n, "typing")), "the animated ellipsis shows reconnect progress");
  const retry = all(pop).find((n) => n.type === "button" && /Retry/.test(text(n)));
  assert.ok(retry, "a Retry affordance is present");
  retry.props.onClick();
  assert.equal(retries.length, 1, "Retry invokes the provided action");
  app.unmount();
});

// ---------------------------------------------------------------- offline shell polish

test("#121 design round: the offline shell is a polished hero with icon-above-ellipsis and Retry", () => {
  const shell = read("src/components/ConnectionLost.vue");
  assert.match(shell, /TypingEllipsis size="lg"/, "the animated ellipsis joins the hero composition");
  assert.match(shell, /class="welcome connection-lost"/, "the gradient hero language is kept");
  assert.match(shell, /connection-lost-icon/, "the icon-above composition is kept");
  assert.match(shell, /Retry connection/, "the retry affordance is kept");
  const { root, app } = (() => {
    const C = compileVue("src/components/ConnectionLost.vue", {
      "@lucide/vue": LucideStub,
      "../pwa/offline-banner": loadTs("src/pwa/offline-banner.ts"),
    });
    return mount(C, { installed: true, retry: () => {} });
  })();
  const hero = find(root, (n) => hasClass(n, "connection-lost"));
  assert.ok(all(hero).some((n) => hasClass(n, "typing") && hasClass(n, "typing--lg")), "the polished shell animates while it waits");
  app.unmount();
});
