// Issue #121 follow-up (operator report from PR #122 testing): an unreachable
// hub server never moved the stream to 'offline', so the ConnectionLost screen
// never replaced the workspace and the sidebar stuck on "loading". Root cause:
// 'offline' was only set when EventSource reached CLOSED, but an unreachable
// server keeps retrying from CONNECTING with error events forever. Non-browser
// tests only: HubStream with a stubbed EventSource and mocked timers, plus a
// Vue host renderer (no DOM, no browser) for the ConnectionLost handoff.
import { test, afterEach, beforeEach, mock } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { parse, compileScript } from "@vue/compiler-sfc";
import ts from "typescript";
import * as Vue from "vue";

import {
  HubStream,
  UNREACHABLE_OFFLINE_MS,
} from "../apps/fleet-web-fe/src/client/stream";

// ---------------------------------------------------------------- stubs

const globalAny = globalThis as typeof globalThis & {
  EventSource?: unknown;
  fetch?: unknown;
};
let savedEventSource: unknown;
let savedFetch: unknown;

beforeEach(() => {
  savedEventSource = globalAny.EventSource;
  savedFetch = globalAny.fetch;
});
afterEach(() => {
  if (savedEventSource === undefined) delete globalAny.EventSource;
  else globalAny.EventSource = savedEventSource;
  if (savedFetch === undefined) delete globalAny.fetch;
  else globalAny.fetch = savedFetch;
  mock.timers.reset();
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

const globalAnySetFetch = () => {
  globalAny.fetch = (async () =>
    ({ ok: true, status: 200, text: async () => "" }) as unknown as Response) as typeof fetch;
};
const hello = (source: StubEventSource, streamId = "stream-1") =>
  source.receive({ sub: "hello", frame: { type: "stream", streamId } });

// ---------------------------------------------------------------- stream-level offline modeling

test("#121: an unreachable hub (error events, never CLOSED, no hello) becomes offline after the bounded window", () => {
  StubEventSource.instances = [];
  globalAnySetFetch();
  globalAny.EventSource = StubEventSource;
  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    assert.equal(UNREACHABLE_OFFLINE_MS, 8_000, "the window matches the SW navigation timeout");
    const stream = new HubStream();
    stream.start();
    const source = StubEventSource.instances[0];
    const states: string[] = [];
    stream.onState((s) => states.push(s));
    // The server is down: error events fire repeatedly, readyState stays CONNECTING.
    source.fail(false);
    // 'connecting' is the initial state, so a repeated CONNECTING error fires
    // no change event yet; the assertion is on the state itself.
    assert.deepEqual(states, [], "no transition yet while still in the window");
    assert.equal(stream.state, "connecting", "an unreachable hub degrades to connecting only");
    mock.timers.tick(UNREACHABLE_OFFLINE_MS - 1);
    assert.equal(stream.state, "connecting", "just under the window, still waiting");
    mock.timers.tick(1);
    assert.equal(stream.state, "offline", "no frame within the window = offline");
    assert.ok(states.includes("offline"), "the offline transition was reported to subscribers");
    assert.equal(StubEventSource.instances.length, 1, "the CONNECTING path does not recreate the source");
    // Repeated error events after going offline do not flip it back to connecting.
    source.fail(false);
    assert.equal(stream.state, "offline", "offline persists while the server stays unreachable");
    stream.stop();
  } finally {
    mock.timers.reset();
  }
});

test("#121: a normal hub restart does not false-positive: hello within the window stays live", () => {
  StubEventSource.instances = [];
  globalAnySetFetch();
  globalAny.EventSource = StubEventSource;
  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    const stream = new HubStream();
    stream.start();
    const source = StubEventSource.instances[0];
    hello(source);
    assert.equal(stream.state, "live", "the restart hello arrived");
    // A later transient error still connects; hello returns well inside 8 s.
    source.fail(false);
    assert.equal(stream.state, "connecting");
    hello(source, "stream-2");
    mock.timers.tick(UNREACHABLE_OFFLINE_MS * 3);
    assert.equal(stream.state, "live", "frames keep the stream live; no offline false-positive");
    // Any received frame disarms the check too.
    source.fail(false);
    source.receive({ sub: "d/x", frame: { type: "network", devices: [] } });
    mock.timers.tick(UNREACHABLE_OFFLINE_MS * 3);
    assert.equal(stream.state, "connecting", "frames alone disarm the unreachable check");
    stream.stop();
  } finally {
    mock.timers.reset();
  }
});

test("#121: offline recovers to live/normal when the next hello arrives", () => {
  StubEventSource.instances = [];
  globalAnySetFetch();
  globalAny.EventSource = StubEventSource;
  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    const stream = new HubStream();
    stream.start();
    const source = StubEventSource.instances[0];
    const states: string[] = [];
    stream.onState((s) => states.push(s));
    source.fail(false);
    mock.timers.tick(UNREACHABLE_OFFLINE_MS);
    assert.equal(stream.state, "offline", "unreachable = offline");
    // The server comes back: EventSource (still CONNECTING internally) gets data.
    hello(source);
    assert.equal(stream.state, "live", "the next hello restores the normal flow");
    // After recovery, the unreachable gate re-arms: another outage still trips it.
    source.fail(false);
    mock.timers.tick(UNREACHABLE_OFFLINE_MS);
    assert.equal(stream.state, "offline", "a second outage is detected again");
    stream.stop();
  } finally {
    mock.timers.reset();
  }
});

test("#121: the CLOSED reconnect path is unchanged and the armed check does not fire on it", () => {
  StubEventSource.instances = [];
  globalAnySetFetch();
  globalAny.EventSource = StubEventSource;
  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    const stream = new HubStream();
    stream.start();
    const first = StubEventSource.instances[0];
    first.fail(true); // readyState CLOSED: the hub said the stream ended
    assert.equal(stream.state, "offline", "CLOSED still goes offline immediately");
    mock.timers.tick(2000);
    assert.equal(StubEventSource.instances.length, 2, "the 2 s CLOSED restart still schedules");
    const second = StubEventSource.instances[1];
    hello(second);
    mock.timers.tick(UNREACHABLE_OFFLINE_MS * 3);
    assert.equal(stream.state, "live", "recovered from the CLOSED path");
    stream.stop();
  } finally {
    mock.timers.reset();
  }
});

test("#121: a start that never receives any frame (no error events either) also becomes offline", () => {
  StubEventSource.instances = [];
  globalAnySetFetch();
  globalAny.EventSource = StubEventSource;
  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    const stream = new HubStream();
    stream.start();
    assert.equal(stream.state, "connecting");
    mock.timers.tick(UNREACHABLE_OFFLINE_MS);
    assert.equal(stream.state, "offline", "no frame at all within the window = offline");
    // stop() disarms the check: a stopped stream cannot flip states.
    stream.stop();
    const stopped = stream.state;
    mock.timers.tick(UNREACHABLE_OFFLINE_MS * 3);
    assert.equal(stream.state, stopped, "stop() cleared the unreachable timer");
  } finally {
    mock.timers.reset();
  }
});

// ---------------------------------------------------------------- store + rendered handoff

/** Vue host renderer without a DOM (tests/issue121States.test.ts pattern). */
function node(type = "", text = ""): any {
  return Vue.markRaw({ type, text, children: [], props: {}, style: {}, parent: null });
}
const renderer = Vue.createRenderer<any, any>({
  createElement: node, createText: (t) => node("#text", t), createComment: (t) => node("#comment", t),
  setText: (n, t) => { n.text = t; }, setElementText: (n, t) => { n.text = t; n.children = []; },
  parentNode: (n) => n.parent, nextSibling: (n) => n.parent?.children[n.parent.children.indexOf(n) + 1],
  patchProp: (n, k, _p, v) => { n.props[k] = v; },
  insert(n, p, a) { n.parent = p; const i = a && p.children.includes(a) ? p.children.indexOf(a) : p.children.length; p.children.splice(i, 0, n); },
  remove(n) { const old = n.parent; if (old) { const i = old.children.indexOf(n); if (i >= 0) old.children.splice(i, 1); } n.parent = null; },
});
function mount(component: any, props: any = {}) { const root = node("root"); const app = renderer.createApp(component, props); app.mount(root); return { root, app }; }
function all(n: any): any[] { return [n, ...n.children.flatMap(all)]; }
const text = (n: any): string => (n.type === "#comment" ? "" : n.text) + n.children.map(text).join("");

const require_ = createRequire(import.meta.url);
const FE = new URL("../apps/fleet-web-fe/", import.meta.url);
const read = (f: string) => readFileSync(new URL(f, FE), "utf8");

test("#121: streamState offline (from the unreachable gate) makes hubOffline true and ConnectionLost renders", () => {
  // Store side: the real store with a faked stream; drive the same 'offline'
  // state the unreachable gate now reports.
  const noop = () => {};
  (globalThis as any).window ??= { matchMedia: () => ({ matches: false, addEventListener: noop }) };
  (globalThis as any).document ??= { hidden: false, addEventListener: noop, querySelector: () => null };
  (globalThis as any).navigator ??= { userAgent: "node" };
  const stateFns: ((s: string) => void)[] = [];
  const networkFns: ((d: unknown[]) => void)[] = [];
  const fakeStream: Record<string, unknown> = {
    route: () => () => {},
    set: () => {},

    state: "connecting",
    onNetwork: (fn: (d: unknown[]) => void) => (networkFns.push(fn), () => void 0),
    onState: (fn: (s: string) => void) => (stateFns.push(fn), () => void 0),
    setInstallIdResolver: () => {},
    refreshInstallId: async () => {},
  };
  const store = (() => {
    const source = read("src/client/store.ts");
    const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
    const exports: any = {};
    const req = (id: string) => {
      if (id === "./stream" || id === "../client/stream") return { HubStream: function () { return fakeStream; } };
      if (id === "./hub")
        return {
          hub: { uiSet: async () => {}, uiGet: async () => undefined, network: async () => ({ devices: [], configFile: "" }) },
          deviceClient: () => ({}),
          message: (e: unknown) => String(e),
        };
      if (id === "../pwa/notifications")
        return { autoSubscribePushThread: async () => {}, currentPushSubscriptionId: async () => undefined, onPushSubscriptionChange: () => {}, resolvePushCredential: async () => "" };
      if (id === "./composables")
        return {
          useNetwork: () => ({ devices: Vue.ref([]), tree: Vue.ref([]), model: { devices: [], apply: () => {} } }),
          useSession: () => ({ state: Vue.ref({ agents: [], tasks: [] }), status: Vue.ref("idle"), fault: Vue.ref("") }),
          useAgent: () => ({ state: Vue.ref({ ready: false, items: [], running: false, docs: {} }), status: Vue.ref("idle"), fault: Vue.ref(""), version: Vue.ref(0), reconnect: () => {} }),
          useDevice: () => ({ sharedState: Vue.ref(), activity: Vue.ref([]), status: Vue.ref("idle") }),
          AGENT_DOCS: [], agentSub: () => "", sessionSub: () => "", deviceSub: () => "",
        };
      if (id.startsWith("@sdk/"))
        return require_(new URL(`../../fleet-sdk/src/${id.slice("@sdk/".length).replace(/\.js$/, "")}.js`, import.meta.url).href);
      console.error("REQ-ID:", id);
      console.error("STORE-REQ-ID:", id);
      // Transpiled store.ts uses relative requires that would resolve against
      // this test file; map client-relative ids to the front-end source tree.
      if (id.startsWith("./") || id.startsWith("../"))
        return require_(new URL(`src/client/${id.replace(/\.js$/, "")}.ts`, FE).href);
      return require_(id);
    };
    new Function("require", "exports", code)(req, exports);
    return exports;
  })();

  assert.equal(store.hubOffline.value, false, "connecting is not offline");
  assert.equal(store.networkReady.value, false, "waiting for data while connecting");
  for (const fn of stateFns) fn("offline");
  assert.equal(store.hubOffline.value, true, "the unreachable-gate offline state reaches the store");
  assert.equal(store.networkReady.value, false);
  // Rendered side: the ConnectionLost screen replaces the workspace on hubOffline.
  const banner = read("src/pwa/offline-banner.ts");
  const connectionLost = (() => {
    const source = read("src/components/ConnectionLost.vue");
    const { descriptor } = parse(source);
    const compiled = compileScript(descriptor, { id: "test", inlineTemplate: true });
    const code = ts.transpileModule(compiled.content, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
    const exports: any = {};
    const req = (id: string) => {
      if (id === "../pwa/offline-banner") {
        const b = ts.transpileModule(banner, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
        const be: any = {};
        new Function("require", "exports", b)(require_, be);
        return be;
      }
      if (id.startsWith("@lucide/vue"))
        return { RefreshCw: () => Vue.h("i", { class: "lucide-stub" }), WifiOff: () => Vue.h("i", { class: "lucide-stub" }) };
      if (id.endsWith("Button.vue")) return function () { return Vue.h("button"); };
      if (id.endsWith("TypingEllipsis.vue"))
        return function () { return Vue.h("div", { class: "typing typing--lg" }); };
      console.error("REQ-ID:", id);
      return require_(id);
    };
    new Function("require", "exports", code)(req, exports);
    return exports.default;
  })();
  const { root, app } = mount(connectionLost, { installed: false });
  const hero = all(root).find((n: any) => typeof n.props.class === "string" && n.props.class.includes("connection-lost"));
  assert.ok(hero, "the connection-lost screen renders when the hub gate is offline");
  assert.match(text(hero), /Cannot reach the Fleet server/);
  assert.match(text(hero), /connection to the hub was lost/);
  assert.ok(!text(hero).includes("fleet-network.yaml"), "no server-data affordances while unreachable");
  app.unmount();
});
