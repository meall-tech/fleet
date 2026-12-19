#!/usr/bin/env node
// Non-browser smoke + pack round-trip verification for the deno-compiled
// fleet-backend binary (#174). Expects a binary from
// scripts/build-backend-deno.mjs (default: dist/fleet-backend-deno).
//
// Checks, in order:
//  1. Boot the binary on a free port with an isolated FLEET_HOME and work dir
//     under /tmp (never touches real fleet data or fleet-network.yaml).
//  2. GET /healthz returns {ok:true}; GET /v1/device reports the real
//     @earendil-works/pi-durable version (createRequire lookup inside the
//     compiled snapshot) and apiVersion 1.
//  3. Pack round-trip: build a pack zip with the repo's pack builder, POST it
//     to /v1/packs/install, and assert the pack's backend entry (imported from
//     disk with a ?sha256= cache buster) registers without an activation
//     error — proving runtime dynamic import from disk works in the binary.
//  4. GET /v1/packs and /v1/tree respond; DELETE the pack uninstalls cleanly.
//  5. Embedded web UI hub (#174): the compiled binary also serves the prebuilt
//     fleet-web frontend on FLEET_HUB_PORT (index.html, hashed asset,
//     SPA fallback, service worker) and /api/network responds.
//  6. fleet-cli-deno (if present next to the backend binary): service install
//     --dry-run renders a systemd unit / launchd plist with ExecStart pointing
//     at the backend binary.
//
// Usage: node scripts/test-backend-deno.mjs [path-to-binary]
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFile } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const binary = resolve(process.argv[2] ?? join(repoRoot, "dist", "fleet-backend-deno"));
const TOKEN = "smoke-" + "0".repeat(32);
let failures = 0;
const check = (name, ok, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}`);
  if (!ok) failures++;
};

const home = mkdtempSync(join(tmpdir(), "fleet-deno-home."));
const work = mkdtempSync(join(tmpdir(), "fleet-deno-work."));
// Free port: let the OS pick by binding once and reusing the number.
const { createServer } = await import("node:net");
const port = await new Promise((resolvePort) => {
  const server = createServer();
  server.listen(0, "127.0.0.1", () => {
    resolvePort(server.address().port);
    server.close(); // free the port before the backend binds it
  });
});
const hubPort = await new Promise((resolvePort) => {
  const server = createServer();
  server.listen(0, "127.0.0.1", () => {
    resolvePort(server.address().port);
    server.close();
  });
});

console.log(`booting ${binary} on 127.0.0.1:${port} (FLEET_HOME=${home})`);
const child = spawn(binary, [], {
  env: { PATH: "/usr/bin:/bin", HOME: home, FLEET_HOME: home, FLEET_PROVIDER: "faux", FLEET_TOKEN: TOKEN, FLEET_START_DIRS: work, FLEET_PORT: String(port), FLEET_HOST: "127.0.0.1", FLEET_HUB_PORT: String(hubPort), FLEET_HUB_HOST: "127.0.0.1" },
  stdio: ["ignore", "pipe", "pipe"],
});
let bootLog = "";
child.stdout.on("data", (d) => { bootLog += d; });
child.stderr.on("data", (d) => { bootLog += d; });
const auth = { Authorization: `Bearer ${TOKEN}` };

try {
  // 1-2. Boot + health + device info.
  let health = null, device = null;
  for (let i = 0; i < 60 && (!health || !device); i++) {
    await new Promise((r) => setTimeout(r, 1000));
    try {
      const h = await fetch(`http://127.0.0.1:${port}/healthz`, { signal: AbortSignal.timeout(3000) });
      health = await h.json();
      const d = await fetch(`http://127.0.0.1:${port}/v1/device`, { headers: auth, signal: AbortSignal.timeout(3000) });
      device = await d.json();
    } catch { /* booting */ }
  }
  check("boot: /healthz responds", health?.ok === true);
  const expectedDurable = JSON.parse(await readFile(join(repoRoot, "apps/fleet-backend/node_modules/@earendil-works/pi-durable/package.json"), "utf8")).version;
  check("createRequire pi-durable version resolves in compiled snapshot", device?.durableVersion === expectedDurable, `${device?.durableVersion} (expected ${expectedDurable})`);
  check("device: apiVersion 1", device?.apiVersion === 1);
  check("device: start dirs isolated", Array.isArray(device?.startDirs) && device.startDirs[0] === work);

  // 3. Pack round-trip: build -> install (disk dynamic import of backend entry) -> list -> uninstall.
  const packScript = "npm run pack:agent-safety --silent";
  const buildPack = spawnSync("bash", ["-lc", packScript], { cwd: join(repoRoot, "apps/fleet-backend"), encoding: "utf8" });
  check("pack build succeeds", buildPack.status === 0, buildPack.stderr?.slice(0, 300));
  const zip = await readFile(join(repoRoot, "dist/fleet-agent-safety.zip"));
  const install = await fetch(`http://127.0.0.1:${port}/v1/packs/install`, { method: "POST", headers: { ...auth, "Content-Type": "application/zip" }, body: zip });
  const installed = await install.json();
  check("pack install accepted", [200, 201].includes(install.status) && installed?.id === "fleet-agent-safety", install.status === 200 || install.status === 201 ? "" : JSON.stringify(installed).slice(0, 300));
  const packs = await (await fetch(`http://127.0.0.1:${port}/v1/packs`, { headers: auth })).json();
  const safety = packs.find((p) => p.id === "fleet-agent-safety");
  check("pack backend entry imported from disk (no activation error)", safety?.installed === true && !safety?.error, safety?.error ?? "");
  check("pack archive sha recorded", typeof safety?.archiveSha256 === "string" && safety.archiveSha256.length === 64);

  // 4. Tree endpoint + clean uninstall.
  const tree = await (await fetch(`http://127.0.0.1:${port}/v1/tree`, { headers: auth })).json();
  check("tree responds with sessions", Array.isArray(tree?.sessions));
  const un = await fetch(`http://127.0.0.1:${port}/v1/packs/fleet-agent-safety`, { method: "DELETE", headers: auth });
  const unBody = await un.json();
  check("pack uninstall clean", un.status === 200 && unBody?.uninstalled === true);

  // 5. Embedded web UI hub (#174).
  const hub = `http://127.0.0.1:${hubPort}`;
  const uiRoot = await fetch(`${hub}/`, { signal: AbortSignal.timeout(3000) });
  const uiHtml = await uiRoot.text();
  check("embedded UI: / serves index.html", uiRoot.status === 200 && uiRoot.headers.get("content-type")?.includes("text/html") && uiHtml.includes("<div"), uiRoot.status === 200 ? "" : String(uiRoot.status));
  const assetPath = uiHtml.match(/\/assets\/[^"]+\.js/)?.[0];
  if (assetPath) {
    const asset = await fetch(`${hub}${assetPath}`, { signal: AbortSignal.timeout(3000) });
    check("embedded UI: hashed asset served", asset.status === 200 && asset.headers.get("content-type")?.includes("javascript"));
  } else check("embedded UI: hashed asset served", false, "no /assets/*.js reference in index.html");
  const spa = await fetch(`${hub}/sessions/open`, { signal: AbortSignal.timeout(3000) });
  check("embedded UI: SPA fallback returns index.html", spa.status === 200 && (await spa.text()).includes("<div"));
  const api = await fetch(`${hub}/api/network`, { signal: AbortSignal.timeout(3000) });
  check("embedded UI: /api/network responds", api.status === 200 && Array.isArray((await api.json())?.devices));

  // 6. fleet-cli-deno dry-run (systemd unit / launchd plist parity).
  const cliBinary = join(dirname(binary), "fleet-cli-deno");
  if (existsSync(cliBinary)) {
    const dryDir = join(home, "dry-run");
    const cli = spawnSync(cliBinary, ["service", "install", "--dry-run", dryDir], {
      env: { PATH: "/usr/bin:/bin", HOME: home, FLEET_HOME: home, FLEET_HUB_PORT: String(hubPort) },
      encoding: "utf8",
    });
    check("cli: service install --dry-run succeeds", cli.status === 0, cli.stderr?.slice(0, 300));
    const unitFile = join(dryDir, "meall-fleet.service");
    if (existsSync(unitFile)) {
      const unit = await readFile(unitFile, "utf8");
      check("cli: unit ExecStart runs the backend binary", unit.includes(`ExecStart=${binary}`));
      check("cli: unit carries FLEET_HOME + hub env", unit.includes(`Environment=FLEET_HOME=${home}`) && unit.includes(`Environment=FLEET_HUB_PORT=${hubPort}`));
    }
  } else check("cli: dry-run skipped (fleet-cli-deno not built)", true, "optional");
} finally {
  child.kill("SIGTERM");
  await new Promise((r) => setTimeout(r, 500));
  child.kill("SIGKILL");
  if (bootLog.trim()) console.log("--- boot log ---\n" + bootLog.trim());
  await rm(home, { recursive: true, force: true });
  await rm(work, { recursive: true, force: true });
}
process.exit(failures ? 1 : 0);
