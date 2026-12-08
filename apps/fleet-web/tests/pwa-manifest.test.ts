// #89 acceptance 3 + 8: manifest validation and static shortcuts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { resolve, dirname } from "node:path";
import { THEME_COLORS } from "../apps/fleet-web-fe/src/design/appIcon";

const feDir = resolve(dirname(fileURLToPath(import.meta.url)), "../apps/fleet-web-fe");
const manifest = JSON.parse(
  readFileSync(resolve(feDir, "public/manifest.webmanifest"), "utf8"),
) as {
  name: string;
  short_name: string;
  id: string;
  start_url: string;
  scope: string;
  display: string;
  background_color: string;
  theme_color: string;
  launch_handler: { client_mode: string };
  icons: { src: string; sizes: string; type: string; purpose: string }[];
  share_target: { action: string; method: string; enctype: string; params: Record<string, string> };
  shortcuts: { name: string; url: string }[];
};

test("manifest: standalone, focus-existing, in-scope identity, matching theme color", () => {
  assert.equal(manifest.name, "MeAll Fleet");
  assert.ok(manifest.short_name.length > 0);
  assert.equal(manifest.display, "standalone");
  assert.equal(manifest.launch_handler.client_mode, "focus-existing");
  assert.equal(manifest.id, "/");
  assert.equal(manifest.start_url, "/");
  assert.equal(manifest.scope, "/");
  // The icon background is #101613, so the Android splash (background_color)
  // matches it for a seamless launch instead of white-on-black (operator
  // decision). theme_color is deliberately ABSENT: Chromium pins the Android
  // navigation bar to the manifest's static theme_color forever (observed:
  // light manifest -> white nav in dark mode; dark manifest -> black nav in
  // light mode); omitting it lets Android use its own system-adaptive nav.
  assert.equal(manifest.background_color, "#101613");
  assert.ok(!("theme_color" in manifest));
});

test("manifest: 192 + 512 any icons and 512 maskable icon", () => {
  const sizes = manifest.icons.map((icon) => icon.sizes);
  assert.ok(sizes.includes("192x192"), "any 192 icon");
  assert.ok(sizes.includes("512x512"), "any 512 icon");
  assert.ok(
    manifest.icons.some((icon) => icon.sizes === "512x512" && icon.purpose === "maskable"),
    "maskable 512 icon",
  );
  assert.ok(manifest.icons.every((icon) => icon.type === "image/png"));
  for (const icon of manifest.icons) assert.match(icon.src, /^\/pwa\//);
});

test("manifest: share target is a text-only POST multipart action in scope", () => {
  assert.equal(manifest.share_target.method, "POST");
  assert.equal(manifest.share_target.enctype, "multipart/form-data");
  assert.equal(manifest.share_target.action, "/share-target");
  assert.deepEqual(Object.keys(manifest.share_target.params).sort(), ["text", "title", "url"]);
  assert.ok(!manifest.share_target.params.files, "first slice is text-only");
});

test("manifest: shortcuts parse and stay in scope", () => {
  assert.ok(Array.isArray(manifest.shortcuts) && manifest.shortcuts.length >= 2);
  for (const shortcut of manifest.shortcuts) {
    assert.ok(shortcut.name.length > 0);
    const url = new URL(shortcut.url, "https://fleet.local");
    assert.equal(url.pathname, "/");
    assert.match(shortcut.url, /^\/(\?.*)?$/);
  }
});

test("index.html links the manifest and carries install-capable meta tags", () => {
  const html = readFileSync(resolve(feDir, "index.html"), "utf8");
  assert.match(html, /<link rel="manifest" href="\/manifest\.webmanifest"/);
  assert.match(html, /apple-mobile-web-app-title/);
});
