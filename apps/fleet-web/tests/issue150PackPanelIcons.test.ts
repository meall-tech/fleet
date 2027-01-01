// #150 regression tests: pack-declared sidebar tab icons (browser-free).
// packPanelIcon resolution via the mounted-harness loader, Inspector.vue
// source-level review (expanded tab bar + collapsed rail + built-in tabs),
// and the browser pack fixture's declared icon.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { parse, compileScript } from "@vue/compiler-sfc";
import ts from "typescript";
import { Puzzle } from "@lucide/vue";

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

const { packPanelIcon } = loadModule("src/design/packIcons.ts");
const lucide: Record<string, unknown> = require_("@lucide/vue");

test("packPanelIcon: declared kebab-case lucide names resolve to the matching component", () => {
  assert.equal(packPanelIcon("globe"), lucide.Globe);
  assert.equal(packPanelIcon("hard-drive"), lucide.HardDrive);
  assert.equal(packPanelIcon("terminal"), lucide.Terminal);
  assert.equal(packPanelIcon("monitor"), lucide.Monitor);
  assert.equal(packPanelIcon("bot"), lucide.Bot);
  assert.notEqual(packPanelIcon("globe"), Puzzle);
});

test("packPanelIcon: absent, empty, malformed and unknown values fall back to the puzzle glyph", () => {
  for (const value of [undefined, null, "", "   ", "Not Kebab!", "globe_x", "5globe", "GLOBE", "no-such-lucide-icon", "exe-dev"]) {
    assert.equal(packPanelIcon(value as never), Puzzle, `${JSON.stringify(value)} falls back to Puzzle`);
  }
});

test("packPanelIcon: repeated calls resolve consistently (pure helper)", () => {
  assert.equal(packPanelIcon("terminal"), packPanelIcon("terminal"));
  assert.equal(packPanelIcon("unknown-name-xyz"), packPanelIcon("also-unknown-abc"));
});

test("panel icon catalog: every descriptor is kebab-case and maps to a lucide component", () => {
  const { PANEL_ICON_COMPONENTS } = loadModule("src/design/packIcons.ts");
  assert.ok(Object.keys(PANEL_ICON_COMPONENTS).length > 20);
  for (const [name, component] of Object.entries(PANEL_ICON_COMPONENTS)) {
    assert.match(name, /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/, `${name} is a stable kebab-case descriptor`);
    assert.ok(typeof component === "object" || typeof component === "function", `${name} maps to a component`);
  }
  // The #127 machine-icon catalog names are all supported.
  assert.equal(PANEL_ICON_COMPONENTS["hard-drive"], lucide.HardDrive);
  assert.equal(PANEL_ICON_COMPONENTS["smartphone"], lucide.Smartphone);
});

/* ---------------------------------------------- Inspector source-level review */
const inspector = readFileSync(
  new URL("../apps/fleet-web-fe/src/components/Inspector.vue", import.meta.url),
  "utf8",
);

test("Inspector: runtime pack panel tabs use the manifest-declared icon resolver", () => {
  const { descriptor } = parse(inspector);
  const compiled = compileScript(descriptor, { id: "review" });
  // The tabs computed resolves runtime panel icons through packPanelIcon.
  assert.match(compiled.content, /\.map\(\(\{ id, component \}\) => \(\{\n    id,\n    label: component\.title,\n    icon: packPanelIcon\(component\.icon\),\n  \}\)\)/);
  // Resolver is imported.
  assert.match(compiled.content, /import \{ packPanelIcon \} from "\.\.\/design\/packIcons"/);
});

test("Inspector: pack tab icons render in both the expanded tab bar and the collapsed rail", () => {
  const templates: string[] = [...inspector.matchAll(/<template>([\s\S]*?)<\/template>/g)].map((m) => m[1]);
  const document = templates.join("\n");
  // Both tab bars render the tab's icon component.
  assert.match(document, /<component\s+:is="t\.icon"\s+:size="18"/);
  assert.match(document, /<component\s+:is="t\.icon"\s+:size="20"/);
});

test("Inspector: built-in tabs keep their hardcoded glyphs (Extend stays Puzzle)", () => {
  const { descriptor } = parse(inspector);
  const compiled = compileScript(descriptor, { id: "review" });
  assert.match(compiled.content, /\{ id: "session", label: "Session", icon: FolderOpen \}/);
  assert.match(compiled.content, /\{ id: "tasks", label: "Tasks", icon: Activity \}/);
  assert.match(compiled.content, /\{ id: "tools", label: "Tools", icon: Wrench \}/);
  assert.match(compiled.content, /\{ id: "extensions", label: "Extend", icon: Puzzle \}/);
});

/* ---------------------------------------------------- browser pack fixture */
test("packs/browser/fleet-pack.json declares an icon on its browser-status panel", () => {
  const fixture = JSON.parse(
    readFileSync(new URL("../../../packs/browser/fleet-pack.json", import.meta.url), "utf8"),
  ) as { components: { ui: { id: string; icon?: string }[] } };
  const panel = fixture.components.ui.find((component) => component.id === "browser-status");
  assert.ok(panel, "fixture declares a browser-status ui component");
  assert.equal(panel.icon, "monitor");
  // The declared descriptor resolves through the same helper the inspector uses.
  assert.equal(packPanelIcon(panel.icon), lucide.Monitor);
});

