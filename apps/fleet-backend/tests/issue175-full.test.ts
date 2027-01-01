// Issue #175 (full single-binary distribution): launcher-level CLI parity,
// embedded web assets, service unit/plist templates, and status output. These
// tests run the real production modules under node:test (non-browser).
import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import express from "express";
import test from "node:test";
import {
  contentTypeFor,
  embeddedWebAssets,
  etagFor,
  mountStaticWeb,
} from "../../fleet-web/apps/fleet-web-hub/src/web-static.js";
import {
  installedUiServiceTarget,
  launchdPlistText,
  serviceWorkDir,
  systemdUnitText,
  type UiServiceSpec,
} from "../src/cli/service.js";
import { formatNetworkStatus } from "../src/cli/status.js";

const spec: UiServiceSpec = {
  binaryPath: "/opt/fleet/bin/fleet",
  fleetHome: "/data/meall-fleet",
  hubHost: "127.0.0.1",
  hubPort: 14781,
  workDir: "/home/fleet",
  logFile: "/data/meall-fleet/ui.log",
};

test("systemd unit mirrors the launcher's template with the binary as ExecStart", () => {
  const text = systemdUnitText(spec);
  assert.match(text, /\[Unit\][\s\S]*Description=MeAll Fleet local UI hub/);
  assert.match(text, /After=network\.target/);
  assert.match(text, /\[Service\][\s\S]*Type=simple/);
  assert.match(text, /WorkingDirectory=\/home\/fleet/);
  assert.match(text, /Environment=FLEET_HOME=\/data\/meall-fleet/);
  assert.match(text, /Environment=FLEET_HUB_HOST=127\.0\.0\.1/);
  assert.match(text, /Environment=FLEET_HUB_PORT=14781/);
  assert.match(text, /ExecStart=\/opt\/fleet\/bin\/fleet ui/);
  assert.match(text, /Restart=on-failure/);
  assert.match(text, /RestartSec=3/);
  assert.match(text, /\[Install\][\s\S]*WantedBy=default\.target/);
});

test("launchd plist mirrors the launcher's template with the binary as ProgramArguments", () => {
  const text = launchdPlistText(spec);
  assert.match(text, /<key>Label<\/key><string>meall-fleet-ui<\/string>/);
  assert.match(text, /<string>\/opt\/fleet\/bin\/fleet<\/string>\s*<string>ui<\/string>/);
  assert.match(text, /<key>WorkingDirectory<\/key><string>\/home\/fleet<\/string>/);
  assert.match(text, /<key>FLEET_HOME<\/key><string>\/data\/meall-fleet<\/string>/);
  assert.match(text, /<key>FLEET_HUB_HOST<\/key><string>127\.0\.0\.1<\/string>/);
  assert.match(text, /<key>FLEET_HUB_PORT<\/key><string>14781<\/string>/);
  assert.match(text, /<key>RunAtLoad<\/key><false\/>/);
  assert.match(text, /<key>KeepAlive<\/key><true\/>/);
  assert.match(text, /<key>StandardOutPath<\/key><string>\/data\/meall-fleet\/ui\.log<\/string>/);
  // XML escaping must not let a path break out of the structure.
  assert.equal(
    launchdPlistText({ ...spec, binaryPath: "/a&b<c>" }).includes("<string>/a&amp;b&lt;c&gt;</string>"),
    true,
  );
});

test("installedUiServiceTarget parses ExecStart and ProgramArguments for the guard", () => {
  assert.equal(installedUiServiceTarget(systemdUnitText(spec)), "/opt/fleet/bin/fleet");
  assert.equal(installedUiServiceTarget(launchdPlistText(spec)), "/opt/fleet/bin/fleet");
  // The launcher's checkout unit points at ./fleet — a different program.
  const checkoutUnit = systemdUnitText(spec).replace(
    "ExecStart=/opt/fleet/bin/fleet ui",
    "ExecStart=/home/me/fleet/fleet ui",
  );
  assert.equal(installedUiServiceTarget(checkoutUnit), "/home/me/fleet/fleet");
  assert.equal(installedUiServiceTarget(undefined), undefined);
  assert.equal(installedUiServiceTarget("garbage"), undefined);
});

test("serviceWorkDir prefers FLEET_NETWORK_FILE, then the nearest fleet-network.yaml, else $HOME", async () => {
  const home = await realpath(await mkdtemp(join(tmpdir(), "fleet175-swd-")));
  try {
    const nested = join(home, "a", "b");
    await mkdir(nested, { recursive: true });
    const exists = (p: string) => p === join(home, "fleet-network.yaml");
    // No FLEET_NETWORK_FILE, no yaml anywhere: $HOME.
    assert.equal(serviceWorkDir(nested, exists, home), home);
    await mkdir(home, { recursive: true });
    await writeFile(join(home, "fleet-network.yaml"), "devices: {}\n");
    // Nearest yaml above the invocation dir.
    assert.equal(serviceWorkDir(nested, (p) => p === join(home, "fleet-network.yaml") || p === nested, home), home);
    // FLEET_NETWORK_FILE wins.
    const prev = process.env.FLEET_NETWORK_FILE;
    process.env.FLEET_NETWORK_FILE = join(home, "custom.yaml");
    try {
      assert.equal(serviceWorkDir(nested, () => false, home), home);
    } finally {
      if (prev === undefined) delete process.env.FLEET_NETWORK_FILE;
      else process.env.FLEET_NETWORK_FILE = prev;
    }
  } finally {
    await rm(home, { recursive: true, force: true });
  }
});

test("formatNetworkStatus matches the ./fleet status rendering", () => {
  assert.equal(
    formatNetworkStatus({ devices: [] }),
    "MeAll Fleet · 0 devices\n  No devices configured.",
  );
  assert.equal(
    formatNetworkStatus({ devices: [] }),
    "MeAll Fleet · 0 devices\n  No devices configured.",
  );
  const text = formatNetworkStatus({
    devices: [
      {
        id: "laptop",
        name: "Work laptop",
        status: "online",
        url: "http://127.0.0.1:4780",
        tree: { sessions: [{ busy: true, agents: [{}] }, { agents: [] }] },
        info: { models: ["m1", "m2"] },
      },
      { id: "box", name: "Box", status: "offline", url: "http://127.0.0.1:4781", error: "refused" },
    ],
  });
  const lines = text.split("\n");
  assert.equal(lines[0], "MeAll Fleet · 2 devices");
  assert.equal(lines[1], "  ● laptop  online       Work laptop");
  assert.equal(lines[2], "    http://127.0.0.1:4780 · 2 sessions · 1 agents · 1 busy · 2 models");
  assert.equal(lines[3], "  ○ box     offline      Box");
  assert.match(lines[5], /refused/);
});

test("contentTypeFor covers the asset kinds vite emits", () => {
  assert.equal(contentTypeFor("index.html"), "text/html; charset=utf-8");
  assert.equal(contentTypeFor("assets/index-123.js"), "text/javascript; charset=utf-8");
  assert.equal(contentTypeFor("assets/index-123.css"), "text/css; charset=utf-8");
  assert.equal(contentTypeFor("site.webmanifest"), "application/manifest+json");
  assert.equal(contentTypeFor("favicon.ico"), "image/x-icon");
  assert.equal(contentTypeFor("pwa/fleet-icon-192.png"), "image/png");
  assert.equal(contentTypeFor("font.woff2"), "font/woff2");
  assert.equal(contentTypeFor("unknown.bin"), undefined);
});

test("embeddedWebAssets strips the embedded dist prefix; absent outside the binary", () => {
  assert.equal(embeddedWebAssets(undefined), undefined);
  assert.equal(embeddedWebAssets([]), undefined);
  const blob = (name: string) => ({ name, arrayBuffer: async () => new ArrayBuffer(0) });
  const assets = embeddedWebAssets([
    blob("dist/index.html"),
    blob("some/build/path/apps/fleet-web-fe/dist/assets/app-1.js"),
    blob("fleet-sources/vendor/tuxee/dist/index.html"),
    blob("fleet-sources/apps/fleet-backend/src/bin.ts"),
    blob("dist/pwa/icon.png"),
  ]);
  assert.ok(assets);
  assert.deepEqual([...assets.keys()].sort(), ["assets/app-1.js", "index.html", "pwa/icon.png"]);
});

test("embeddedWebAssets never reads unrelated embedded deployment sources", async () => {
  const copy = (value: string) => new Uint8Array(Buffer.from(value)).buffer;
  const ignored = (name: string) => ({
    name,
    arrayBuffer: async (): Promise<ArrayBuffer> => {
      assert.fail(`Non-frontend embedded file was read: ${name}`);
    },
  });
  const assets = embeddedWebAssets([
    { name: "apps/fleet-web-fe/dist/index.html", arrayBuffer: async () => copy("frontend") },
    ignored("fleet-sources/vendor/tuxee/dist/index.html"),
    ignored("fleet-sources/apps/fleet-backend/src/bin.ts"),
    ignored("fleet-sources/packs/bundle.json"),
    ignored("fleet-sources/dist/fleet-browser.zip"),
  ]);
  assert.ok(assets);
  assert.deepEqual([...assets.keys()], ["index.html"]);
  assert.equal((await assets.get("index.html"))?.toString(), "frontend");
});

// mountStaticWeb in-memory serving (single-binary mode), exercised over HTTP.
test("mountStaticWeb serves embedded assets over real HTTP", async () => {
  const html = "<!doctype html><title>hub</title>";
  const js = "console.log(1)";
  // Copy: Buffer.from may share a pooled ArrayBuffer with other allocations.
  const copy = (s: string) => new Uint8Array(Buffer.from(s)).buffer;
  const embedded = [
    { name: "dist/index.html", arrayBuffer: async () => copy(html) },
    { name: "dist/assets/app-1.js", arrayBuffer: async () => copy(js) },
  ];
  const app = express();
  app.disable("x-powered-by");
  app.get("/api/network", (_req, res) => res.json({ devices: [] }));
  const mode = await mountStaticWeb(app, "/unused", embedded);
  assert.equal(mode, "embedded");
  await withServer(app, async (base) => {
    assert.equal(await (await fetch(`${base}/`)).text(), html);
    const asset = await fetch(`${base}/assets/app-1.js`);
    assert.equal(asset.status, 200);
    assert.equal(asset.headers.get("content-type"), "text/javascript; charset=utf-8");
    assert.equal(asset.headers.get("cache-control"), "public, max-age=31536000, immutable");
    const index = await fetch(`${base}/anything/spa/route`);
    assert.equal(index.status, 200);
    assert.equal(await index.text(), html);
    // Unknown non-asset paths fall back to the SPA index (same as checkout mode).
    const missing = await fetch(`${base}/no-such.bin`);
    assert.equal(missing.status, 200);
    assert.equal(await missing.text(), html);
    // API routes keep priority over the static fallback.
    assert.deepEqual(await (await fetch(`${base}/api/network`)).json(), { devices: [] });
  });
});

// Checkout-mode identity: with no embedded files the behavior is the original
// express.static(dist) + index.html fallback.
test("mountStaticWeb keeps checkout-mode express.static behavior from disk", async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "fleet175-web-")));
  try {
    await mkdir(join(root, "assets"), { recursive: true });
    await writeFile(join(root, "index.html"), "<!doctype html><title>disk</title>");
    await writeFile(join(root, "assets", "app.js"), "console.log(2)");
    const app = express();
    app.disable("x-powered-by");
    const mode = await mountStaticWeb(app, root, []);
    assert.equal(mode, "disk");
    await withServer(app, async (base) => {
      assert.equal(await (await fetch(`${base}/`)).text(), "<!doctype html><title>disk</title>");
      assert.equal((await fetch(`${base}/assets/app.js`)).status, 200);
      const fallback = await fetch(`${base}/anything`);
      assert.equal(fallback.status, 200);
      assert.equal(await fallback.text(), "<!doctype html><title>disk</title>");
    });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("etagFor is stable per content", () => {
  assert.equal(etagFor(Buffer.from("a")), etagFor(Buffer.from("a")));
  assert.notEqual(etagFor(Buffer.from("a")), etagFor(Buffer.from("b")));
});

test("the full-distribution build path is wired up (#175)", async () => {
  const script = await readFile(
    new URL("../scripts/build-fleet-bun.mjs", import.meta.url),
    "utf8",
  );
  assert.match(script, /--asset=\$\{feDist\}/);
  assert.match(script, /build:fe/);
  assert.match(script, /"bin\.ts"/);
  const pkg = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8"));
  assert.equal(pkg.scripts["build:full"], "bun scripts/build-fleet-bun.mjs");
  const webPkg = JSON.parse(
    await readFile(new URL("../../../apps/fleet-web/package.json", import.meta.url), "utf8"),
  );
  assert.equal(webPkg.scripts["build:fe"], "vite build --config apps/fleet-web-fe/vite.config.ts");
  // The hub anchors on FLEET_HUB_APP_DIR in the compiled binary, dev vite stays runtime-only.
  const hub = await readFile(
    new URL("../../../apps/fleet-web/apps/fleet-web-hub/src/main.ts", import.meta.url),
    "utf8",
  );
  assert.match(hub, /FLEET_HUB_APP_DIR/);
  assert.match(hub, /viteSpecifier/);
  assert.match(hub, /mountStaticWeb\(app/);
  // The CLI dispatcher exposes the launcher-level subcommands.
  const cli = await readFile(new URL("../src/cli.ts", import.meta.url), "utf8");
  for (const cmd of ["serve", "ui", "tui", "status", "service", "install", "uninstall"]) {
    assert.match(cli, new RegExp(`"${cmd}"`));
  }
});

async function withServer(app: express.Express, run: (base: string) => Promise<void>) {
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>((ok) => server.once("listening", ok));
  const address = server.address();
  const base = `http://127.0.0.1:${typeof address === "object" && address ? address.port : 0}`;
  try {
    await run(base);
  } finally {
    server.close();
    server.closeAllConnections();
  }
}
