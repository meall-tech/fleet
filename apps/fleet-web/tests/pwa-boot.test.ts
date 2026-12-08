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
  light: string;
  dark: string;
}

/** Evaluates the boot script against a stubbed head with the media meta pair. */
function runBoot(
  storage: Map<string, string>,
  systemPrefersDark: boolean,
): BootResult {
  const light = { content: "#f4f7f5", media: "(prefers-color-scheme: light)" };
  const dark = { content: "#101613", media: "(prefers-color-scheme: dark)" };
  const link = { href: "/icons/fleet-network.svg" };
  const metas = [light, dark];
  const document = {
    querySelector: (selector: string) =>
      selector === 'link[rel="icon"]' ? link : null,
    querySelectorAll: (selector: string) =>
      selector === 'meta[name="theme-color"]' ? metas : [],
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
  return { icon: link.href, light: light.content, dark: dark.content };
}

test("boot script agrees with appIcon.ts for every theme and mode pair", () => {
  for (const color of COLOR_THEMES) {
    for (const persistedMode of ["light", "dark", "system", "unset"] as const) {
      const storage = new Map<string, string>();
      if (persistedMode !== "unset") storage.set("fleet:theme-mode", persistedMode);
      storage.set("fleet:theme-color", color);
      const boot = runBoot(storage, false);
      assert.equal(boot.icon, APP_ICON_FILES[color], `${color}/${persistedMode}`);
      assert.equal(boot.icon, appIconPathFor(color));
      // Forced light/dark pins both metas to the resolved color; system/unset
      // leaves the light/dark pair split for native media resolution.
      if (persistedMode === "light") {
        assert.equal(boot.light, THEME_COLORS[color].light, `${color}/light meta`);
        assert.equal(boot.dark, THEME_COLORS[color].light, `${color}/light forced dark meta`);
      } else if (persistedMode === "dark") {
        assert.equal(boot.light, THEME_COLORS[color].dark, `${color}/dark forced light meta`);
        assert.equal(boot.dark, THEME_COLORS[color].dark, `${color}/dark meta`);
      } else {
        assert.equal(boot.light, THEME_COLORS[color].light, `${color}/system light meta`);
        assert.equal(boot.dark, THEME_COLORS[color].dark, `${color}/system dark meta`);
      }
    }
  }
});

test("boot script leaves the pair split for system mode so Android resolves natively", () => {
  const boot = runBoot(new Map([["fleet:theme-mode", "system"]]), true);
  assert.equal(boot.light, "#f4f7f5");
  assert.equal(boot.dark, "#101613");
});

test("amber and violet use their distinct light/dark chrome values in the pair", () => {
  const amber = runBoot(new Map([["fleet:theme-mode", "dark"], ["fleet:theme-color", "amber"]]), false);
  assert.equal(amber.light, "#171208");
  assert.equal(amber.dark, "#171208");
  const violet = runBoot(new Map([["fleet:theme-mode", "dark"], ["fleet:theme-color", "violet"]]), false);
  assert.equal(violet.light, "#131021");
  assert.equal(violet.dark, "#131021");
});

test("unset, invalid and corrupt localStorage falls back to green defaults", () => {
  assert.deepEqual(runBoot(new Map(), false), {
    icon: APP_ICON_FILES.green,
    light: "#f4f7f5",
    dark: "#101613",
  });
  assert.equal(
    runBoot(new Map([["fleet:theme-color", "neon-pink"],["fleet:theme-mode", "banana"]]), false).icon,
    APP_ICON_FILES.green,
  );
});

test("boot script throws nothing without localStorage and keeps green defaults", () => {
  const metas = [
    { content: "#f4f7f5", media: "(prefers-color-scheme: light)" },
    { content: "#101613", media: "(prefers-color-scheme: dark)" },
  ];
  const link = { href: "/icons/fleet-network.svg" };
  const document = {
    querySelector: (selector: string) => (selector === 'link[rel="icon"]' ? link : null),
    querySelectorAll: (selector: string) =>
      selector === 'meta[name="theme-color"]' ? metas : [],
  };
  const throwing = { getItem: () => { throw Error("blocked"); } };
  new Function("document", "localStorage", "matchMedia", bootScriptSource())(
    document,
    throwing,
    () => ({ matches: false }),
  );
  assert.equal(metas[0].content, "#f4f7f5");
  assert.equal(metas[1].content, "#101613");
  assert.equal(link.href, "/icons/fleet-network.svg");
});

test("boot script runs synchronously before the module bundle and links the manifest", () => {
  const bootAt = indexHtml.indexOf(bootScriptSource());
  const moduleAt = indexHtml.indexOf('<script type="module" src="/src/main.ts">');
  assert.ok(bootAt >= 0 && moduleAt > bootAt, "boot script precedes the module bundle");
  assert.match(indexHtml, /<link rel="manifest" href="\/manifest\.webmanifest" ?\/?>/);
  assert.match(indexHtml, /apple-mobile-web-app-capable/);
  // Hardcoded no-JS fallbacks equal the green defaults, as a media pair.
  assert.match(indexHtml, /<meta name="theme-color" media="\(prefers-color-scheme: light\)" content="#f4f7f5" ?\/?>/);
  assert.match(indexHtml, /<meta name="theme-color" media="\(prefers-color-scheme: dark\)" content="#101613" ?\/?>/);
  assert.match(indexHtml, /href="\/icons\/fleet-network\.svg"/);
});
