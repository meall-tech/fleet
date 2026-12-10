// #127 regression tests: machine icon descriptors end to end (browser-free).
// DeviceIcon resolution matrix and IconChooser accessibility via mounted
// custom-renderer harnesses (no DOM), hub management endpoints accepting and
// persisting the icon field, and the per-device icon-edit endpoint.
import { test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { parse, compileScript } from "@vue/compiler-sfc";
import ts from "typescript";
import * as Vue from "vue";
import { newToken, tempStore } from "../../fleet-backend/tests/helpers.js";
import { DEVICE_ICONS, DEVICE_ICON_NAMES } from "../../fleet-sdk/src/icons.js";
import { NetworkRegistry } from "../../fleet-sdk/src/node/registry.js";
import express from "express";
import { guard } from "../apps/fleet-web-hub/src/guard.js";
import { DeviceMonitor } from "../apps/fleet-web-hub/src/monitor.js";
import { mountManagement, operatorAuthorization } from "../apps/fleet-web-hub/src/manage.js";


/* ------------------------------------------------ mounted harness (no DOM) */
let focusedHost: any = null;
function node(type = "", text = ""): any {
  return Vue.markRaw({
    type, text, children: [], props: {}, style: {}, parent: null,
    focus() { focusedHost = this; },
    // Scoped lookup so focus navigation can be tested against the chooser's own subtree.
    querySelector(sel: string) {
      const m = sel.match(/\[data-icon-option="([^"]+)"\]/);
      return m ? (all(this).find((n: any) => n.props?.["data-icon-option"] === m[1]) ?? null) : null;
    },
  });
}
const renderer = Vue.createRenderer<any, any>({
 createElement: node, createText: (t: string) => node("#text", t), createComment: (t: string) => node("#comment", t),
 setText: (n: any, t: string) => { n.text = t; }, setElementText: (n: any, t: string) => { n.text = t; n.children = []; },
 parentNode: (n: any) => n.parent, nextSibling: (n: any) => n.parent?.children[n.parent.children.indexOf(n) + 1],
 patchProp: (n: any, k: string, _p: any, v: any) => { n.props[k] = v; },
 insert(n: any, p: any, a: any) { if (n.parent) n.parent.children.splice(n.parent.children.indexOf(n), 1); n.parent = p; const i = a ? p.children.indexOf(a) : -1; p.children.splice(i < 0 ? p.children.length : i, 0, n); },
 remove(n: any) { if (n.parent) n.parent.children.splice(n.parent.children.indexOf(n), 1); n.parent = null; },
});
const all = (n: any): any[] => [n, ...n.children.flatMap(all)];
const find = (n: any, p: (n: any) => boolean): any => { const r = all(n).find(p); assert.ok(r); return r; };

const require_ = createRequire(import.meta.url);
/** Resolve the frontend's `@sdk/*` path alias to the real SDK sources. */
const sdk = (id: string) =>
  require_(new URL(`../../fleet-sdk/src/${id.slice("@sdk/".length).replace(/\.js$/, "")}.js`, import.meta.url).href);

function loadModule(relPath: string) {
  const feUrl = new URL("../apps/fleet-web-fe/", import.meta.url);
  const selfUrl = new URL(relPath, feUrl).href;
  const selfDir = selfUrl.slice(0, selfUrl.lastIndexOf("/") + 1);
  const source = readFileSync(new URL(relPath, feUrl), "utf8");
  const isVue = relPath.endsWith(".vue");
  let code: string;
  if (isVue) {
    const { descriptor } = parse(source);
    const compiled = compileScript(descriptor, { id: "test", inlineTemplate: true, templateOptions: { compilerOptions: { hoistStatic: false } } });
    code = compiled.content;
  } else code = source;
  const transpiled = ts.transpileModule(code, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const exports: any = {};
  const req = (id: string) => {
    if (id.startsWith("@sdk/")) return sdk(id);
    if (id.startsWith(".")) {
      const target = new URL(id, selfDir).href;
      const local = target.slice(feUrl.href.length);
      if (local.endsWith(".vue")) return loadModule(local).default;
      return loadModule(/\.[a-z]+$/.test(local) ? local : local + ".ts");
    }
    return require_(id);
  };
  new Function("require", "exports", transpiled)(req, exports);
  return exports;
}
function mount(component: any, props: any = {}) { const root = node("root"); const app = renderer.createApp(component, props); app.mount(root); return { root, app }; }

/* --------------------------------------------------- DeviceIcon resolution */
function iconLabelOf(root: any): string {
  // The custom renderer exposes no tag names; identify the rendered glyph by
  // its accessible label, which equals the resolved descriptor label.
  const labeled = all(root).find((n) => typeof n.props?.["aria-label"] === "string" && n.props["aria-label"]);
  return labeled ? labeled.props["aria-label"] : "";
}

test("DeviceIcon: stored descriptor wins, heuristics are the fallback, unknown never breaks", () => {
  const { default: DeviceIcon } = loadModule("src/components/DeviceIcon.vue");
  const { DEVICE_ICON_COMPONENTS, CHOOSER_ICONS } = loadModule("src/design/deviceIcons.ts");
  const device = (over: Record<string, unknown>) =>
    ({ id: "d", name: "d", kind: "url", url: "http://d.test", source: "ui", hasToken: false, status: "online", ...over } as never);
  // descriptor → catalog component
  assert.equal(iconLabelOf(mount(DeviceIcon, { device: device({ icon: "router" }) }).root), "Router");
  assert.equal(iconLabelOf(mount(DeviceIcon, { device: device({ icon: "hard-drive" }) }).root), "Storage");
  // no icon → historical heuristic per kind/platform
  assert.equal(iconLabelOf(mount(DeviceIcon, { device: device({ icon: null }) }).root), "Server");
  assert.equal(iconLabelOf(mount(DeviceIcon, { device: device({ icon: null, kind: "local" }) }).root), "This computer");
  assert.equal(
    iconLabelOf(mount(DeviceIcon, { device: device({ icon: null, info: { platform: "darwin" } }) as never }).root),
    "macOS",
  );
  assert.equal(iconLabelOf(mount(DeviceIcon, { device: device({ icon: null, kind: "exe-dev" }) }).root), "exe.dev VM");
  assert.equal(
    iconLabelOf(mount(DeviceIcon, { device: device({ icon: null, url: "https://box.exe.xyz" }) }).root),
    "exe.dev VM",
  );
  // a stored inline-SVG mark wins even when it does not match kind/platform
  assert.equal(iconLabelOf(mount(DeviceIcon, { device: device({ icon: "apple" }) }).root), "Mac");
  assert.equal(iconLabelOf(mount(DeviceIcon, { device: device({ icon: "exe" }) }).root), "exe.dev");
  assert.equal(
    iconLabelOf(mount(DeviceIcon, { device: device({ icon: "apple", info: { platform: "linux" } }) as never }).root),
    "Mac",
  );
  // unknown/legacy descriptor falls back without throwing
  assert.equal(iconLabelOf(mount(DeviceIcon, { device: device({ icon: "legacy-mark" }) }).root), "Server");
  assert.equal(iconLabelOf(mount(DeviceIcon, { device: device({}) }).root), "Server");
  // the chooser preview prop overrides the stored value
  assert.equal(iconLabelOf(mount(DeviceIcon, { icon: "database" }).root), "Database");
  // every non-mark catalog descriptor resolves to a real component
  for (const icon of CHOOSER_ICONS) assert.ok(DEVICE_ICON_COMPONENTS[icon.name], icon.name);
  // the marks are intentionally not lucide components (inline SVG in DeviceIcon)
  assert.equal(DEVICE_ICON_COMPONENTS["exe"], undefined);
  assert.equal(DEVICE_ICON_COMPONENTS["apple"], undefined);
});

/* -------------------------------------------------------- IconChooser a11y */
test("IconChooser: labeled radio group, automatic option and roving tabindex", () => {
  const { default: IconChooser } = loadModule("src/design/IconChooser.vue");
  const { CHOOSER_ICONS } = loadModule("src/design/deviceIcons.ts");
  const updates: string[] = [];
  const { root } = mount(IconChooser, {
    modelValue: "",
    "onUpdate:modelValue": (value: string) => updates.push(value),
  });
  const group = find(root, (n: any) => n.props?.role === "radiogroup");
  assert.equal(group.props["aria-label"], "Device icon");
  const radios = all(group).filter((n: any) => n.props?.role === "radio");
  assert.ok(radios.length >= CHOOSER_ICONS.length + 1);
  assert.equal(radios[0].props["aria-label"], "Automatic");
  assert.ok(radios[0].props["aria-checked"]);
  for (const radio of radios) assert.ok(String(radio.props["aria-label"]).length > 2, "each option is labeled");
  // roving tabindex: exactly one tab stop
  assert.equal(all(group).filter((n: any) => n.props?.tabindex === 0).length, 1);
  // keyboard navigation emits the next descriptor
  group.props.onKeydown?.({ key: "ArrowRight", preventDefault() {} });
  assert.ok(updates.includes(CHOOSER_ICONS[0].name));
  // the search input is labeled
  assert.ok(all(root).some((n: any) => n.props?.["aria-label"] === "Search device icons"));
});

test("IconChooser: choosing an option emits its descriptor; automatic emits empty", () => {
  const { default: IconChooser } = loadModule("src/design/IconChooser.vue");
  const updates: string[] = [];
  const { root } = mount(IconChooser, {
    modelValue: "database",
    "onUpdate:modelValue": (value: string) => updates.push(value),
  });
  const radios = all(find(root, (n: any) => n.props?.role === "radiogroup")).filter((n: any) => n.props?.role === "radio");
  radios[0].props.onClick?.();
  assert.deepEqual(updates, [""]);
  const database = radios.find((n: any) => String(n.props["aria-label"]).startsWith("Database"));
  database.props.onClick?.();
  assert.deepEqual(updates, ["", "database"]);
});

test("IconChooser: keyboard navigation focuses inside this chooser instance only", () => {
  const { default: IconChooser } = loadModule("src/design/IconChooser.vue");
  const g = globalThis as any;
  const prevRaf = g.requestAnimationFrame;
  const prevDoc = g.document;
  g.requestAnimationFrame = (cb: () => void) => { cb(); return 0; };
  g.document = {};
  // Multiple choosers stay mounted side by side, as in the management dialog.
  const a = mount(IconChooser, { modelValue: "" });
  const b = mount(IconChooser, { modelValue: "" });
  assert.notEqual(a.root, b.root);
  const groupA = find(a.root, (n: any) => n.props?.role === "radiogroup");
  groupA.props.onKeydown?.({ key: "ArrowRight", preventDefault() {} });
  // The focus target is resolved within chooser A's own subtree, never chooser B's.
  assert.ok(focusedHost, "a focus target was focused");
  assert.ok(all(a.root).includes(focusedHost), "focused node belongs to chooser A");
  assert.ok(!all(b.root).includes(focusedHost), "focused node must not be chooser B's option");
  focusedHost = null;
  const groupB = find(b.root, (n: any) => n.props?.role === "radiogroup");
  groupB.props.onKeydown?.({ key: "ArrowRight", preventDefault() {} });
  assert.ok(all(b.root).includes(focusedHost), "chooser B navigates within its own subtree");
  assert.ok(!all(a.root).includes(focusedHost));
  g.requestAnimationFrame = prevRaf;
  g.document = prevDoc;
});

/* ---------------------------------------------- hub management icon plumbing */

test("hub: attach/provision endpoints persist the icon; device-icon edits any device", async () => {
  const t = await tempStore();
  const token = newToken();
  const core = createServer((req, res) => {
    if (req.headers.authorization !== `Bearer ${token}`) { res.writeHead(401).end(); return; }
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ apiVersion: 1, uid: "icon-core", name: "Icon", models: [] }));
  });
  core.listen(0, "127.0.0.1");
  await once(core, "listening");
  const address = core.address();
  assert.ok(address && typeof address === "object");
  const file = join(t.root, "fleet-network.yaml");
  writeFileSync(file, "devices: {}\n");
  const registry = new NetworkRegistry(join(t.root, "hub", "network.sqlite"));
  const monitor = new DeviceMonitor(registry);
  const authorization = operatorAuthorization("127.0.0.1", { FLEET_HUB_OPERATOR_KEY: "c".repeat(64) });
  const key = authorization.key;
  const app = express();
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const hostHeader = `127.0.0.1:${(server.address() as { port: number }).port}`;
  app.use("/api", guard(new Set([hostHeader])), express.json({ limit: "256kb" }));
  mountManagement(app, file, "127.0.0.1", registry, monitor, t.root, authorization);
  app.get("/api/network", (_req, res) => res.json({ devices: monitor.network() }));
  const base = `http://${hostHeader}`;
  const post = (path: string, body: unknown, authorizationHeader = `Bearer ${key}`) =>
    fetch(`${base}/api/network/management/${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: authorizationHeader, origin: base },
      body: JSON.stringify(body),
    });
  const icons = async () =>
    ((await (await fetch(`${base}/api/network`)).json()) as { devices: { id: string; icon: string | null }[] }).devices;
  try {
    // management endpoints reject unauthenticated and unknown-descriptor calls
    const unauthenticated = (await post("attach-url", { id: "nas" }, "")).status;
    assert.ok([403, 421].includes(unauthenticated), `unauthenticated status ${unauthenticated}`);
    const bad = await post("attach-url", { id: "nas", token, url: `http://localhost:${address.port}`, icon: "no-such-icon" });
    assert.equal(bad.status, 400);
    assert.equal(readFileSync(file, "utf8"), "devices: {}\n");
    const good = await post("attach-url", { id: "nas", token, url: `http://localhost:${address.port}`, icon: "hard-drive" });
    assert.equal(good.status, 201);
    const yaml = readFileSync(file, "utf8");
    assert.ok(yaml.includes("icon: hard-drive"), yaml);
    assert.equal((await icons()).find((d) => d.id === "nas")!.icon, "hard-drive");
    // per-device metadata edit: clear and re-set the descriptor
    const cleared = await post("device-icon", { id: "nas", icon: "" });
    assert.equal(cleared.status, 200);
    assert.deepEqual(await cleared.json(), { id: "nas", icon: null });
    assert.ok(!readFileSync(file, "utf8").includes("icon"));
    const again = await post("device-icon", { id: "nas", icon: "database" });
    assert.deepEqual(await again.json(), { id: "nas", icon: "database" });
    assert.ok(readFileSync(file, "utf8").includes("icon: database"));
    assert.equal((await icons()).find((d) => d.id === "nas")!.icon, "database");
    // editing an unknown device 404s; unknown descriptors 400
    assert.equal((await post("device-icon", { id: "ghost", icon: "box" })).status, 404);
    assert.equal((await post("device-icon", { id: "nas", icon: "nope" })).status, 400);
    // provisioning accepts an icon descriptor in the request; unknown ones 400
    assert.equal(
      (await post("provision", { operation: crypto.randomUUID(), id: "sandbox", kind: "docker", icon: "container" })).status,
      202,
    );
    assert.equal(
      (await post("provision", { operation: crypto.randomUUID(), id: "sandbox", kind: "docker", icon: "nope" })).status,
      400,
    );
  } finally {
    monitor.stop();
    server.close();
    core.close();
    registry.close();
    await t.cleanup();
  }
});

test("icon catalog shared between hub and frontend is complete", () => {
  assert.ok(DEVICE_ICONS.length >= 16);
  assert.deepEqual([...DEVICE_ICON_NAMES].sort(), DEVICE_ICONS.map((i) => i.name).sort());
});
