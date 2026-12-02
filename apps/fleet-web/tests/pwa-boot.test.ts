// #89 acceptance 1–2: pre-paint theme boot correctness and placement.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { resolve, dirname } from "node:path";
import {
  APP_ICON_FILES,
  THEME_COLORS,
  appIconPathFor,
  themeColorFor,
  COLOR_THEMES,
} from "../apps/fleet-web-fe/src/design/appIcon";
import { COLOR_THEMES } from "../apps/fleet-web-fe/src/design/theme";

const feDir = resolve(dirname(fileURLToPath(import.meta.url)), "../apps/fleet-web-fe");
const indexHtml = readFileSync(resolve(feDir, "index.html"), "utf8");

/** Extracts the synchronous inline boot script (the first classic script). */
function bootScriptSource(): string {
  const match = indexHtml.match(/<script>\n([\s\S]*?)<\/script>/);
  assert.ok(match, "index.html carries an inline pre-paint boot script");
  return match[1];
}

interface BootResult {
  icon: string;
  chrome: string;
}

/** Evaluates the boot script against a stubbed head with one meta + one link. */
function runBoot(
  storage: Map<string, string>,
  systemPrefersDark: boolean,
): BootResult {
  const meta = { content: "#f4f7f5" };
  const link = { href: "/icons/fleet-network.svg" };
  const document = {
    querySelector: (selector: string) =>
      selector === 'meta[name="theme-color"]' ? meta : selector === 'link[rel="icon"]' ? link : null,
  };
  const localStorage = {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
  };
  const matchMedia = () => ({ matches: systemPrefersDark });
  new Function("document", "localStorage", "matchMedia", bootScriptSource())(
    document,
    localStorage,
    matchMedia,
  );
  return { icon: link.href, chrome: meta.content };
}

test("boot script agrees with appIcon.ts for every theme and mode pair", () => {
  for (const color of COLOR_THEMES) {
    for (const persistedMode of ["light", "dark", "system", "unset"] as const) {
      for (const prefersDark of [false, true]) {
        const storage = new Map<string, string>();
        if (persistedMode !== "unset") storage.set("fleet:theme-mode", persistedMode);
        storage.set("fleet:theme-color", color);
        const boot = runBoot(storage, prefersDark);
        const mode = persistedMode === "unset" ? "system" : persistedMode;
        assert.equal(boot.icon, APP_ICON_FILES[color], `${color}/${mode}`);
        assert.equal(boot.icon, appIconPathFor(color));
        assert.equal(
          boot.chrome,
          themeColorFor(color, mode, prefersDark),
          `${color}/${mode}/dark=${prefersDark}`,
        );
        assert.equal(boot.chrome, THEME_COLORS[color][mode === "system" ? (prefersDark ? "dark" : "light") : mode]);
      }
    }
  }
});

test("boot script resolves system mode via prefers-color-scheme before first paint", () => {
  const light = runBoot(new Map([["fleet:theme-mode", "system"]]), false);
  const dark = runBoot(new Map([["fleet:theme-mode", "system"]]), true);
  assert.equal(light.chrome, "#f4f7f5");
  assert.equal(dark.chrome, "#101613");
});

test("amber and violet use their distinct light/dark chrome values", () => {
  const amber = runBoot(new Map([["fleet:theme-mode", "dark"], ["fleet:theme-color", "amber"]]), false);
  assert.equal(amber.chrome, "#171208");
  const violet = runBoot(new Map([["fleet:theme-mode", "dark"], ["fleet:theme-color", "violet"]]), false);
  assert.equal(violet.chrome, "#131021");
});

test("unset, invalid and corrupt localStorage falls back to green defaults", () => {
  assert.deepEqual(runBoot(new Map(), false), {
    icon: APP_ICON_FILES.green,
    chrome: "#f4f7f5",
  });
  assert.equal(
    runBoot(new Map([["fleet:theme-color", "neon-pink"],["fleet:theme-mode", "banana"]]), false).icon,
    APP_ICON_FILES.green,
  );
});

test("boot script throws nothing without localStorage and keeps green defaults", () => {
  const meta = { content: "#f4f7f5" };
  const link = { href: "/icons/fleet-network.svg" };
  const document = {
    querySelector: (selector: string) =>
      selector === 'meta[name="theme-color"]' ? meta : selector === 'link[rel="icon"]' ? link : null,
  };
  const throwing = { getItem: () => { throw Error("blocked"); } };
  new Function("document", "localStorage", "matchMedia", bootScriptSource())(
    document,
    throwing,
    () => ({ matches: false }),
  );
  assert.equal(meta.content, "#f4f7f5");
  assert.equal(link.href, "/icons/fleet-network.svg");
});

test("boot script runs synchronously before the module bundle and links the manifest", () => {
  const bootAt = indexHtml.indexOf(bootScriptSource());
  const moduleAt = indexHtml.indexOf('<script type="module" src="/src/main.ts">');
  assert.ok(bootAt >= 0 && moduleAt > bootAt, "boot script precedes the module bundle");
  assert.match(indexHtml, /<link rel="manifest" href="\/manifest\.webmanifest" ?\/?>/);
  assert.match(indexHtml, /apple-mobile-web-app-capable/);
  // Hardcoded no-JS fallbacks equal the green defaults.
  assert.match(indexHtml, /<meta name="theme-color" content="#f4f7f5" ?\/?>/);
  assert.match(indexHtml, /href="\/icons\/fleet-network\.svg"/);
});
