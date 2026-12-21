import { defineConfig, type Plugin } from "vite";
import vue from "@vitejs/plugin-vue";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync, readdirSync, existsSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { generateIcons } from "./scripts/generate-pwa-icons";

const sdk = fileURLToPath(new URL("../../../fleet-sdk/src", import.meta.url));

/**
 * App identity (#93): git short SHA of the working tree, injected as
 * __APP_BUILD__, plus the Fleet release version (#193) as the *offline
 * fallback* for __APP_VERSION__ — read from the single release-driven source
 * (apps/fleet-backend/package.json, synced by fleet-release-version.mjs), never
 * from this app's own manifest. At runtime the About section prefers the
 * version served by /healthz (see src/version.ts); the define is only a
 * graceful fallback for tests/offline rendering.
 */
function appIdentity() {
  let version = "unknown";
  try {
    version = JSON.parse(readFileSync(resolve(fileURLToPath(new URL("../../../fleet-backend/", import.meta.url)), "package.json"), "utf8")).version ?? version;
  } catch {
    /* keep the fallback */
  }
  let build = "dev";
  try {
    build = execFileSync("git", ["rev-parse", "--short", "HEAD"], { encoding: "utf8" }).trim() || build;
  } catch {
    /* no git: keep the fallback */
  }
  return { version, build };
}
const { version: APP_VERSION, build: APP_BUILD } = appIdentity();

/** Generates the maskable/any PWA PNGs into dist after the build. */
function pwaIcons(): Plugin {
  return {
    name: "fleet-pwa-icons",
    apply: "build",
    closeBundle() {
      const dist = resolve(fileURLToPath(new URL(".", import.meta.url)), "dist");
      try {
        const { output } = generateIcons(dist);
        if (output.length) console.log(`[fleet-pwa] icons generated: ${output.join(", ")}`);
      } catch (e) {
        console.warn(`[fleet-pwa] icon generation skipped: ${(e as Error).message}`);
      }
    },
  };
}

/**
 * Rewrites dist/sw.js: injects the content-hashed build id into the cache name
 * and the list of hashed build assets into the precache manifest. The SW only
 * ever precaches static assets (meall rule); hashed assets are also cached at
 * runtime on first fetch.
 */
function precacheManifest(): Plugin {
  return {
    name: "fleet-pwa-precache",
    apply: "build",
    closeBundle() {
      const dist = resolve(fileURLToPath(new URL(".", import.meta.url)), "dist");
      const swPath = resolve(dist, "sw.js");
      if (!existsSync(swPath)) return;
      const assets: string[] = [];
      const assetsDir = resolve(dist, "assets");
      if (existsSync(assetsDir)) {
        for (const entry of readdirSync(assetsDir))
          if (/\.(js|css|woff2?|png|svg)$/.test(entry)) assets.push(`/assets/${entry}`);
      }
      const buildId = createHash("sha256")
        .update(assets.sort().join("|"))
        .digest("hex")
        .slice(0, 12);
      let sw = readFileSync(swPath, "utf8");
      sw = sw.replace(
        'const BUILD_ID = /*__FLEET_BUILD__*/ "v1";',
        `const BUILD_ID = /*__FLEET_BUILD__*/ ${JSON.stringify(buildId)};`,
      );
      sw = sw.replace(
        "/*__FLEET_PRECACHE__*/ []",
        JSON.stringify(assets.sort()),
      );
      writeFileSync(swPath, sw);
      console.log(`[fleet-pwa] sw.js build ${buildId}, ${assets.length} hashed assets precached`);
    },
  };
}

export default defineConfig({
  root: fileURLToPath(new URL(".", import.meta.url)),
  plugins: [vue(), pwaIcons(), precacheManifest()],
  resolve: { alias: { "@sdk": sdk } },
  define: {
    __APP_VERSION__: JSON.stringify(APP_VERSION),
    __APP_BUILD__: JSON.stringify(APP_BUILD),
  },
  server: {
    host: "127.0.0.1",
    fs: { allow: [fileURLToPath(new URL("../../../..", import.meta.url))] },
  },
  build: { outDir: "dist", emptyOutDir: true },
});
