// #89 acceptance 5: offline fallback page retry probe logic.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { resolve, dirname } from "node:path";

const feDir = resolve(dirname(fileURLToPath(import.meta.url)), "../apps/fleet-web-fe");
const html = readFileSync(resolve(feDir, "public/offline.html"), "utf8");
const scriptSource = html.match(/<script>\n([\s\S]*?)<\/script>/)?.[1] ?? "";

interface ProbeHarness {
  probe: () => void;
  listeners: Map<string, (() => void)[]>;
  status: { textContent: string };
  button: { disabled: boolean; listeners: ((event?: unknown) => void)[] };
  reloads: number;
  fetches: string[];
  respond: (ok: boolean) => void;
}

function harness(): ProbeHarness {
  const status = { textContent: "" };
  const button = {
    disabled: false,
    listeners: [] as ((event?: unknown) => void)[],
    addEventListener: (_type: string, fn: (event?: unknown) => void) => button.listeners.push(fn),
  };
  const listeners = new Map<string, (() => void)[]>();
  const state = { reloads: 0, fetches: [] as string[], respond: (_ok: boolean) => {} };
  const document = {
    getElementById: (id: string) => (id === "retry" ? button : id === "status" ? status : null),
    addEventListener: (type: string, fn: () => void) => {
      (listeners.get(type) ?? listeners.set(type, []).get(type)!).push(fn);
    },
    visibilityState: "visible",
  };
  const window = {
    addEventListener: (type: string, fn: () => void) => {
      (listeners.get(`window:${type}`) ?? listeners.set(`window:${type}`, []).get(`window:${type}`)!).push(fn);
    },
  };
  const fetchImpl = (_url: string, init: { method: string }) => {
    state.fetches.push(init.method);
    return new Promise<ResponseLike>((resolve) => {
      state.respond = (ok: boolean) => resolve({ ok } as ResponseLike);
    });
  };
  type ResponseLike = { ok: boolean };
  new Function("document", "window", "fetch", "setTimeout", "clearTimeout", "setInterval", "location", scriptSource)(
    document,
    window,
    fetchImpl,
    (_fn: () => void, _ms: number) => 1,
    () => {},
    () => 2,
    { reload: () => state.reloads++ },
  );
  return {
    probe: () => button.listeners.forEach((fn) => fn()),
    listeners,
    status,
    button,
    get reloads() {
      return state.reloads;
    },
    get fetches() {
      return state.fetches;
    },
    respond: (ok: boolean) => state.respond(ok),
  };
}

test("offline.html: manual retry probes with HEAD, reloads on success, reports on failure", async () => {
  const h = harness();
  h.probe();
  assert.deepEqual(h.fetches, ["HEAD"]);
  assert.equal(h.button.disabled, true, "retry disabled while probing");
  assert.match(h.status.textContent, /Checking/);
  h.respond(true);
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(h.reloads, 1);
  assert.match(h.status.textContent, /Back online/);
  // Failure path: status text, button re-enabled.
  const h2 = harness();
  h2.probe();
  h2.respond(false);
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(h2.reloads, 0);
  assert.match(h2.status.textContent, /Still offline/);
  assert.equal(h2.button.disabled, false);
});

test("offline.html: auto-retry on `online` and on visibility, guarded against re-entry", async () => {
  const h = harness();
  assert.ok(h.listeners.has("window:online"), "listens for the online event");
  assert.ok(h.listeners.has("visibilitychange"), "listens for visibility");
  h.probe();
  h.probe(); // a second click while probing must be a no-op
  assert.equal(h.fetches.length, 1, "re-entry guard");
  h.respond(true);
});

test("offline.html serves the same dark chrome color and links the green favicon", () => {
  assert.match(html, /<meta name="theme-color" content="#101613" ?\/?>/);
  assert.match(html, /href="\/icons\/fleet-network-green\.svg"/);
});
