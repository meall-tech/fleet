// Issue #129 boot-overlay polish: dark-first canvas like the installed PWA
// splash, a >=1s minimum-visibility beat before the fade-out, and a mark
// sized at the splash's proportional scale.
// Non-browser only: Vue host renderer (no DOM/browser), module source
// cross-checks and pure CSS-value computation — no rendered-geometry claims.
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

// ---------------------------------------------------------------- Vue host renderer (issue121 pattern)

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
  const srcDir = new URL("src/", FE);
  const resolveId = (id: string) => {
    if (!id.startsWith(".")) return id;
    if (id.startsWith("./")) return new URL(id.replace("./", "components/"), srcDir).href;
    return new URL(id.replace(/^\.\.\//, ""), srcDir).href;
  };
  const req = (id: string) => {
    if (id in mocks) return mocks[id];
    if (id.endsWith("client/store") || id === "./store" || id === "../client/store") return storeMocks.get(relPath) ?? {};
    const resolved = resolveId(id);
    if (resolved.endsWith(".vue")) return compileVue(resolved.replace(/^.*fleet-web-fe\//, ""), mocks);
    if (resolved.endsWith(".ts")) return loadTs(resolved.replace(/^.*fleet-web-fe\//, "src/"), mocks);
    // Extension-less relative import (e.g. "../design/bootTimings"): try the .ts source.
    try {
      return loadTs(resolved.replace(/^.*fleet-web-fe\//, "src/") + ".ts", mocks);
    } catch { /* fall through */ }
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
    if (id.startsWith(".")) {
      const resolved = new URL(id.replace(/\.js$/, ".ts"), baseDir).href;
      if (resolved.endsWith(".ts")) return loadTs(resolved.slice(resolved.indexOf("fleet-web-fe/") + "fleet-web-fe/".length), mocks);
      try {
        return loadTs(resolved.slice(resolved.indexOf("fleet-web-fe/") + "fleet-web-fe/".length) + ".ts", mocks);
      } catch { /* fall through */ }
      return require_(resolved);
    }
    return require_(id);
  };
  new Function("require", "exports", code)(req, exports);
  return exports;
}
function all(n: any): any[] { return [n, ...n.children.flatMap(all)]; }
const hasClass = (n: any, c: string) => typeof n.props.class === "string" && n.props.class.split(/\s+/).includes(c);
const find = (n: any, p: (x: any) => boolean): any => all(n).find(p);

// ---------------------------------------------------------------- BootOverlay mounting

function mountBootOverlay(opts: { boot?: Vue.Ref<boolean>; theme?: string; light?: boolean } = {}) {
  (globalThis as any).requestAnimationFrame ??= (cb: (t: number) => void) => cb(0);
  const boot = opts.boot ?? Vue.ref(false);
  const C = compileVue("src/components/BootOverlay.vue", {
    "../client/store": { bootReady: boot },
    "../design/appIcon": {
      SPLASH_BACKGROUND: "#101613",
      appThemeColor: Vue.ref(opts.theme ?? "#101613"),
      appResolvedLight: Vue.ref(opts.light ?? false),
    },
  });
  const root = node("root");
  const exited: number[] = [];
  const app = renderer.createApp({
    setup() {
      return () => Vue.h(C, { onExited: () => void exited.push(performance.now()) });
    },
  });
  app.mount(root);
  const overlay = find(root, (n) => hasClass(n, "boot-overlay"));
  return { root, app, boot, exited, overlay };
}

async function wait(ms = 5) {
  await new Promise((r) => setTimeout(r, ms));
}

// ---------------------------------------------------------------- AC1: dark-first canvas

test("#129: the overlay's first paint is the dark splash canvas even under a light resolved theme", async () => {
  // Light resolved theme: appThemeColor (the chrome color the pre-#121 code
  // would have painted first) is light, resolved mode is light.
  const { overlay, app } = mountBootOverlay({ theme: "#f4f7f5", light: true });
  assert.equal(overlay.props.style.background, "#101613",
    "first paint is the manifest splash canvas, not the light theme color");
  await wait();
  assert.equal(overlay.props.style.background, "#f4f7f5",
    "after the first painted frame the canvas cross-fades to the light theme color");
  app.unmount();
});

test("#129: under a dark resolved theme the canvas stays on the splash dark with no transition", async () => {
  const { overlay, app } = mountBootOverlay({ theme: "#101613", light: false });
  assert.equal(overlay.props.style.background, "#101613", "first paint is the splash canvas");
  await wait();
  assert.equal(overlay.props.style.background, "#101613",
    "a dark resolved theme keeps the splash canvas — nothing to fade");
  app.unmount();
});

test("#129: the splash canvas constant has one source of truth (manifest, boot script, appIcon)", () => {
  const manifest = JSON.parse(read("public/manifest.webmanifest"));
  assert.equal(manifest.background_color, "#101613", "the installed splash paints dark unconditionally");
  const { SPLASH_BACKGROUND } = loadTs("src/design/appIcon.ts") as { SPLASH_BACKGROUND: string };
  assert.equal(SPLASH_BACKGROUND, manifest.background_color,
    "the overlay's constant is the manifest background_color, not a divergent re-hardcoding");
  // The index.html pre-paint boot script paints the same dark canvas for the
  // green-family themes while the app loads.
  const bootScript = read("index.html");
  const darks = [...bootScript.matchAll(/"(#[0-9a-f]{6})"/g)].map((m) => m[1]);
  assert.ok(darks.includes(SPLASH_BACKGROUND), "the boot script's dark value matches the splash canvas");
  // The green-family dark chrome colors share the constant too.
  const appIconSource = read("src/design/appIcon.ts");
  assert.ok(!/dark: "#101613"/.test(appIconSource),
    "green-family dark chrome references SPLASH_BACKGROUND instead of re-hardcoding it");
  assert.match(appIconSource, /dark: SPLASH_BACKGROUND/);
});

// ---------------------------------------------------------------- AC2: minimum 1s visibility

test("#129: bootReady firing immediately still keeps the overlay on screen for the >=1s beat", async () => {
  const boot = Vue.ref(false);
  const mountedAt = performance.now();
  const { overlay, app, boot: flip, exited } = mountBootOverlay({ boot });
  // bootReady flips within the first few ms of first paint (fast/cached boot).
  flip.value = true;
  await wait(600);
  assert.ok(!hasClass(overlay, "fading"), "the fade must not start inside the first second");
  assert.equal(exited.length, 0, "no unmount signal before the beat is over");
  await wait(1200); // ~1.8s total
  assert.ok(hasClass(overlay, "fading"), "the fade starts after the 1s beat");
  assert.equal(exited.length, 1, "the overlay reports exited once, after the fade");
  const exitedAt = exited[0] - mountedAt;
  assert.ok(exitedAt >= 1400,
    `exited fires no earlier than ~1s beat + 420ms fade (got ${exitedAt.toFixed(0)}ms)`);
  app.unmount();
});

test("#129: bootReady firing after the beat starts the fade without an extra delay", async () => {
  const boot = Vue.ref(false);
  const { overlay, app, boot: flip, exited } = mountBootOverlay({ boot });
  await wait(1400); // first paint was ~at mount; 1400ms of visibility already
  const flippedAt = performance.now();
  flip.value = true;
  await wait(30);
  assert.ok(hasClass(overlay, "fading"), "a late bootReady starts the fade immediately");
  await wait(600);
  assert.equal(exited.length, 1, "the unmount signal follows the fade");
  assert.ok(exited[0] - flippedAt >= 380, "the unmount waits ~the full fade duration");
  app.unmount();
});

test("#129: the unmount delay derives from the boot-fade token, not a magic number", () => {
  const tokens = read("src/design/tokens.css");
  const tokenMatch = tokens.match(/--duration-boot-fade:\s*(\d+)ms/);
  assert.ok(tokenMatch, "the boot fade token exists");
  const tokenMs = Number(tokenMatch![1]);
  const { BOOT_FADE_UNMOUNT_MS, MIN_VISIBLE_MS } = loadTs("src/design/bootTimings.ts") as {
    BOOT_FADE_UNMOUNT_MS: number; MIN_VISIBLE_MS: number;
  };
  assert.equal(BOOT_FADE_UNMOUNT_MS, tokenMs,
    "the overlay's unmount delay mirrors --duration-boot-fade (tokens.css + bootTimings.ts in lockstep)");
  assert.equal(MIN_VISIBLE_MS, 1000, "the minimum-visibility beat is 1s");
  const overlaySource = read("src/components/BootOverlay.vue");
  assert.ok(!/setTimeout\(\(\) => emit\("exited"\), \d+\)/.test(overlaySource.replace(/, BOOT_FADE_UNMOUNT_MS/, "")),
    "no bare magic-number unmount delay in the component");
  assert.match(overlaySource, /BOOT_FADE_UNMOUNT_MS/, "the component uses the shared constant");
  assert.match(overlaySource, /MIN_VISIBLE_MS/, "the component uses the shared beat constant");
});

// ---------------------------------------------------------------- AC3: splash mark scale

test("#129: the mark renders at the platform splash icon's proportional scale", () => {
  const overlaySource = read("src/components/BootOverlay.vue");
  const markMatch = overlaySource.match(/\.boot-mark\s*\{[^}]*width:\s*([\d.]+)vmin/);
  assert.ok(markMatch, "the mark width is a fixed proportional viewport width (no arbitrary clamp)");
  assert.ok(!/clamp\(/.test(markMatch![0]), "the old 96px/176px clamp is gone");
  const vmin = parseFloat(markMatch![1]);
  // Pure CSS-value computation (no rendered geometry): Chromium's installed-
  // PWA splash renders the manifest icon at ~192 CSS px on a ~360 CSS px
  // minimum viewport dimension — the documented reference device scale.
  const atReferenceViewport = (vmin / 100) * 360;
  assert.ok(Math.abs(atReferenceViewport - 192) < 2,
    `53vmin at the 360dp reference viewport is ~192dp (got ${atReferenceViewport.toFixed(1)}px)`);
  // The scale is documented next to the --splash-* tokens so the splash<->overlay
  // contract stays reviewable.
  const tokens = read("src/design/tokens.css");
  assert.match(tokens, /--splash-green-a/, "the splash palette tokens exist");
  assert.match(tokens, /splash\s+mark 1:1/s, "the tokens document the splash mark scale contract");
  assert.match(overlaySource, /53% of the viewport's\s*\n?\s*minimum side/,
    "the component documents the chosen proportional width");
});

// ---------------------------------------------------------------- Regressions: #121 behaviors preserved

test("#129: the #121 overlay contract still holds (mark-only, role=status, style binding, App handoff)", () => {
  const overlaySource = read("src/components/BootOverlay.vue");
  assert.match(overlaySource, /role="status"/);
  assert.match(overlaySource, /:style="\{ background: splashBackground \}"/,
    "the overlay still paints its own splash background");
  assert.match(overlaySource, /boot-fleet-node/, "the mark reuses the splash gradient geometry");
  assert.match(overlaySource, /mark-accent[\s\S]*?accentFading/, "the accent cross-fade layer remains");
  assert.match(overlaySource, /opacity var\(--duration-boot-fade\) ease/,
    "the fade-out still uses the boot-fade token");
  const app = read("src/App.vue");
  assert.match(app, /<BootOverlay v-if="bootOverlayVisible" @exited="bootOverlayVisible = false" \/>/,
    "the App handoff is unchanged");
});
