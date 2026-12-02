// #93 regression tests: About + Settings modal. Non-browser tests following
// the themeEngine.test.ts (DOM stubbing) and design-primitives.test.ts
// (source assertions) patterns. No browsers, no .mjs suites.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

import {
  notificationUi,
  installUi,
  versionLabel,
} from "../apps/fleet-web-fe/src/pwa/settingsModel";
import type { InstallState } from "../apps/fleet-web-fe/src/pwa/install";
import { appVersionInfo } from "../apps/fleet-web-fe/src/version";
import {
  APP_REPO_URL,
  LEARNING_CALLOUT,
  LEARNING_STEPS,
  SETTINGS_SECTIONS,
} from "../apps/fleet-web-fe/src/components/settingsContent";
import {
  setThemeMode,
  setColorTheme,
  getThemeMode,
  getColorTheme,
  COLOR_THEMES,
} from "../apps/fleet-web-fe/src/design/theme";

const feRoot = join(dirname(fileURLToPath(import.meta.url)), "..", "apps", "fleet-web-fe");
const read = (f: string) => readFileSync(join(feRoot, f), "utf8");

// ---------------------------------------------------------------- notifications

test("notification UI covers all five permission states with honest copy", () => {
  const granted = notificationUi("granted");
  assert.equal(granted.badge, "Granted");
  assert.equal(granted.canEnable, false);
  assert.equal(granted.canTest, true, "granted users can send the local test");

  const denied = notificationUi("denied");
  assert.equal(denied.canEnable, false, "browser-level denial cannot be re-asked from the page");
  assert.equal(denied.canTest, false);

  const def = notificationUi("default");
  assert.equal(def.canEnable, true, "default state offers the Enable action");
  assert.equal(def.canTest, false, "test is disabled before permission is granted");

  const noWorker = notificationUi("no-worker");
  assert.equal(noWorker.canEnable, false);
  assert.equal(noWorker.canTest, false, "no service worker → no routed test notification");
  assert.match(noWorker.description, /reload/i);

  const unsupported = notificationUi("unsupported");
  assert.equal(unsupported.canEnable, false);
  assert.equal(unsupported.canTest, false);
  assert.match(unsupported.description, /unavailable/i);

  // Honest scope: copy never promises backend push.
  assert.match(notificationUi("granted").description, /notification source/i);
});

// ---------------------------------------------------------------- install state

test("install UI maps the #89 state machine onto copy and actions", () => {
  const base: InstallState = { event: null, installed: false, manual: false };
  const fakeEvent = {
    preventDefault: () => {},
    prompt: async () => {},
    userChoice: Promise.resolve({ outcome: "accepted" as const }),
  } as unknown as NonNullable<InstallState["event"]>;

  const hidden = installUi(base);
  assert.equal(hidden.showInstall, false, "no beforeinstallprompt → Install button hidden");
  assert.equal(hidden.showManualSteps, false);
  assert.equal(hidden.installed, false);

  const offered = installUi({ ...base, event: fakeEvent });
  assert.equal(offered.showInstall, true, "captured event → Install button shown");
  assert.equal(offered.showManualSteps, false);

  const installed = installUi({ ...base, installed: true });
  assert.equal(installed.installed, true);
  assert.equal(installed.showInstall, false, "appinstalled/standalone → no install button");
  assert.match(installed.status, /installed/i);

  const manual = installUi({ ...base, manual: true });
  assert.equal(manual.showManualSteps, true, "iOS/Safari → manual steps shown");
  assert.equal(manual.showInstall, false);
});

// ---------------------------------------------------------------- app identity

test("appVersionInfo falls back gracefully when the Vite defines are absent", () => {
  // tsx --test does not inject __APP_VERSION__/__APP_BUILD__.
  const info = appVersionInfo();
  assert.equal(info.version, "unknown");
  assert.equal(info.build, "dev");
});

test("vite.config injects the package version and git build id", () => {
  const manifest = JSON.parse(read("package.json"));
  assert.equal(manifest.version, "0.1.0", "fleet-web-fe carries a version field");
  const config = read("vite.config.ts");
  assert.match(config, /__APP_VERSION__:\s*JSON\.stringify\(APP_VERSION\)/);
  assert.match(config, /__APP_BUILD__:\s*JSON\.stringify\(APP_BUILD\)/);
  assert.match(config, /rev-parse.*--short.*HEAD/, "build id is the short git SHA");
});

test("versionLabel composes the About identity line", () => {
  assert.equal(versionLabel("0.1.0", "6bd9f5f"), "Version 0.1.0 · Build 6bd9f5f");
  assert.equal(versionLabel("", "dev"), "Build dev");
  assert.equal(versionLabel("0.1.0", ""), "Version 0.1.0");
});

// ---------------------------------------------------------------- wiring / dialog

test("the settings dialog kind replaces the help dialog and keeps /help working", () => {
  const store = read("src/client/store.ts");
  assert.match(store, /kind:\s*"settings";\s*section\?:\s*string/);
  assert.doesNotMatch(store, /kind:\s*"help"/, "the old help dialog kind is retired");

  const commands = read("src/client/commands.ts");
  assert.match(
    commands,
    /name:\s*"help"[\s\S]{0,220}kind:\s*"settings",\s*section:\s*"help"/,
    "/help opens the settings modal with the Getting started section active",
  );

  const app = read("src/App.vue");
  assert.match(app, /kind:\s*'settings'/, "the header button opens the settings dialog");
  assert.doesNotMatch(app, /kind:\s*'help'/);
  assert.match(app, /<SettingsModal/, "App.vue mounts the settings modal");
  assert.match(app, /@request-install="requestInstall"/, "install button delegates to the shared controller");
  assert.match(app, /:install-state="installState"/);
  // Header theme picker stays; the modal reuses the same theme engine.
  assert.match(app, /theme-picker/);
  assert.match(app, /setThemeMode|pickThemeMode/);

  const modal = read("src/components/SettingsModal.vue");
  assert.match(modal, /setThemeMode|setColorTheme/, "Appearance writes through the theme engine");
  assert.match(modal, /requestNotificationAccess/);
  assert.match(modal, /showLocalNotification/);
  assert.match(modal, /manualInstallSteps|installSteps/, "PWA section surfaces manual guidance");
  assert.match(modal, /modal-backdrop/, "reuses the existing dialog system");
});

// ---------------------------------------------------------------- content parity

test("all former help-modal content stays reachable inside the modal", () => {
  assert.equal(LEARNING_STEPS.length, 6, "the six-step durable list is preserved");
  assert.match(LEARNING_STEPS[0].title, /Pick a device/);
  assert.match(LEARNING_STEPS[1].title, /close the browser/);
  assert.match(LEARNING_STEPS[2].title, /fork/i);
  assert.match(LEARNING_STEPS[3].title, /Interrupt/);
  assert.match(LEARNING_STEPS[4].title, /boundaries/);
  assert.match(LEARNING_STEPS[5].title, /Restart a device/);
  assert.match(LEARNING_CALLOUT, /exactly-once/, "the idempotency callout is preserved");
  assert.ok(
    SETTINGS_SECTIONS.some((s) => s.id === "help"),
    "Getting started remains a modal section",
  );
  assert.ok(
    ["about", "appearance", "pwa", "notifications", "help"].every((id) =>
      SETTINGS_SECTIONS.some((s) => s.id === id),
    ),
  );
  assert.equal(APP_REPO_URL, "https://github.com/meall-tech/fleet");
});

// ---------------------------------------------------------------- theme binding

test("Appearance controls read and write mode/color through the theme engine", () => {
  const keys = ["document", "localStorage", "matchMedia"] as const;
  const descriptors = keys.map((k) => Object.getOwnPropertyDescriptor(globalThis, k));
  const storage = new Map<string, string>();
  const root = { dataset: {} as Record<string, string>, style: { colorScheme: "" } };
  Object.defineProperty(globalThis, "document", { configurable: true, value: { documentElement: root } });
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: { getItem: (k: string) => storage.get(k) ?? null, setItem: (k: string, v: string) => storage.set(k, v) },
  });
  Object.defineProperty(globalThis, "matchMedia", {
    configurable: true,
    value: () => ({ matches: false, addEventListener: () => {} }),
  });
  try {
    // Single source of truth: the modal calls the same setters as the header picker.
    for (const mode of ["system", "light", "dark"] as const) {
      setThemeMode(mode);
      assert.equal(getThemeMode(), mode);
      assert.equal(storage.get("fleet:theme-mode"), mode, "persisted");
    }
    for (const color of COLOR_THEMES.slice(0, 3)) {
      setColorTheme(color);
      assert.equal(getColorTheme(), color);
      assert.equal(root.dataset.theme, color, "applied immediately");
    }
  } finally {
    keys.forEach((k, i) => {
      const d = descriptors[i];
      if (d) Object.defineProperty(globalThis, k, d);
      else Reflect.deleteProperty(globalThis, k);
    });
  }
});
