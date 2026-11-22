// Trusted root reporter never imports candidate code. Only the capability-free UID 1000 child executes packs.
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { inspectPack } from "../src/pack-validation.js";
import type { AgentDetail, AgentExtensions, AgentSummary, DeviceInfo, SessionSummary } from "../../fleet-sdk/src/api.js";
import type { InstalledPack } from "../../fleet-sdk/src/packs.js";

const checks: string[] = [];
let child: ChildProcess | undefined;
let childOutput = "";
const token = randomBytes(32).toString("hex"), base = "http://127.0.0.1:4789";
const workspace = "/work/workspace", home = "/work/home", dataDir = "/work/fleet";

async function request<T>(path: string, method = "GET", body?: unknown): Promise<T> {
  if (!child || child.exitCode !== null || child.signalCode !== null) throw Error("Disposable backend child exited before lifecycle probes completed");
  const response = await fetch(`${base}/v1${path}`, { method, headers: { authorization: `Bearer ${token}`, ...(body === undefined ? {} : { "content-type": Buffer.isBuffer(body) ? "application/zip" : "application/json" }) }, body: body === undefined ? undefined : Buffer.isBuffer(body) ? new Uint8Array(body) : JSON.stringify(body), signal: AbortSignal.timeout(15000) });
  if (!response.ok) throw Error(`${method} ${path}: HTTP ${response.status}: ${(await response.text()).slice(0, 4096)}`);
  const result = await response.json() as T;
  if (child.exitCode !== null || child.signalCode !== null) throw Error("Disposable backend child exited during lifecycle probe");
  return result;
}
async function start() {
  // setuid clears inherited permitted/effective capabilities. Check this before any backend/candidate import.
  const bootstrap = `
    import { mkdirSync, readFileSync } from "node:fs";
    const status = readFileSync("/proc/self/status", "utf8");
    if (process.getuid() !== 1000 || process.geteuid() !== 1000 || process.getgid() !== 1000 ||
        process.getgroups().some(group => group !== 1000) ||
        !/^CapEff:\\s+0+$/m.test(status) || !/^CapPrm:\\s+0+$/m.test(status)) {
      throw Error("Disposable backend must run as UID/GID 1000 with zero capabilities");
    }
    for (const path of ${JSON.stringify([workspace, home, dataDir])}) mkdirSync(path, { recursive: true, mode: 0o700 });
  `;
  child = spawn(process.execPath, ["--disable-sigusr1", "--import", `data:text/javascript,${encodeURIComponent(bootstrap)}`, "--import", "tsx", resolve("src/main.ts"), "--host", "127.0.0.1", "--port", "4789"], {
    uid: 1000, gid: 1000,
    cwd: process.cwd(), env: { PATH: process.env.PATH, HOME: home, TMPDIR: "/tmp", LANG: "C.UTF-8", TSX_DISABLE_CACHE: "1", FLEET_HOME: home, FLEET_DATA_DIR: dataDir, FLEET_ENV_FILE: "/work/absent.env", FLEET_TOKEN: token, FLEET_PROVIDER: "faux", FLEET_DEVICE_NAME: "isolated-pack-validator", FLEET_START_DIRS: workspace }, stdio: ["ignore", "pipe", "pipe"],
  });
  child.on("error", error => { childOutput += String(error); });
  const capture = (bytes: Buffer) => { if (childOutput.length < 16384) childOutput += bytes.toString("utf8").slice(0, 16384 - childOutput.length); };
  child.stdout?.on("data", capture); child.stderr?.on("data", capture);
  for (let n = 0; n < 200; n++) {
    if (child.exitCode !== null || child.signalCode !== null) throw Error("Disposable backend failed startup");
    try { await request<DeviceInfo>("/device"); return; } catch (error) { if (n === 199) throw error; }
    await delay(100);
  }
}
async function stop() {
  if (!child) return;
  const current = child;
  if (current.exitCode !== null || current.signalCode !== null) throw Error("Disposable backend terminated before requested shutdown");
  const { promise: exited, resolve: done } = Promise.withResolvers<number | null>();
  current.once("exit", code => done(code));
  current.kill("SIGTERM");
  const timer = setTimeout(() => current.kill("SIGKILL"), 15000);
  let code: number | null;
  try { code = await exited; } finally { clearTimeout(timer); child = undefined; }
  if (code !== 0) throw Error(`Disposable backend shutdown failed: ${code}`);
}

try {
  assert.equal(process.getuid?.(), 0, "Trusted reporter requires a separate root identity");
  assert(process.execArgv.includes("--disable-sigusr1"), "Trusted reporter must disable signal-activated inspector");
  const bytes = await readFile("/candidate.zip"), pkg = JSON.parse(await readFile("package.json", "utf8"));
  const validation = inspectPack(bytes, { sdk: 1, fleetApi: 1, piDurable: pkg.dependencies["@earendil-works/pi-durable"] });
  assert.equal(validation.static.status, "passed", validation.static.errors.join("; "));
  const manifest = validation.manifest!;
  await start(); checks.push("real-backend-startup");
  const existing = await request<SessionSummary>("/sessions", "POST", { name: "Before activation", cwd: workspace, model: { provider: "faux", modelId: "echo" } });
  const installed = await request<InstalledPack>("/packs/install", "POST", bytes);
  assert.equal(installed.id, manifest.id); assert.equal(installed.archiveSha256, validation.sha256); checks.push("install-exact-archive-sha256");
  await request(`/packs/${manifest.id}/activate`, "POST", {});
  const active = (await request<InstalledPack[]>("/packs")).find(pack => pack.id === manifest.id);
  assert.equal(active?.lifecycle, "active"); checks.push("activation-existing-session");
  const future = await request<SessionSummary>("/sessions", "POST", { name: "After activation", cwd: workspace, model: { provider: "faux", modelId: "echo" } });
  checks.push("create-session-with-active-contributions");
  for (const session of [existing, future]) {
    const catalog = await request<AgentExtensions>(`/sessions/${session.id}/agents/main/extensions`);
    assert(Array.isArray(catalog.extensions) && Array.isArray(catalog.packs));
    const names = new Set(catalog.extensions.filter(extension => extension.packId === manifest.id).map(extension => extension.name));
    for (const extension of manifest.components.extensions) assert(names.has(extension.id), `Declared extension not registered: ${extension.id}`);
    // The pack API selects only optional extensions. Managed role extensions must never be assigned to Main.
    if (names.size) await request(`/sessions/${session.id}/agents/main/packs/${manifest.id}`, "PATCH", { enabled: true });
    const agents = await request<AgentSummary[]>(`/sessions/${session.id}/agents`);
    for (const agent of agents) {
      const detail = await request<AgentDetail>(`/sessions/${session.id}/agents/${agent.id}`);
      assert(Array.isArray(detail.tools));
      assert(detail.tools.every(tool => typeof tool.name === "string" && ["safe", "unsafe"].includes(tool.replay)));
    }
    await request(`/sessions/${session.id}/inspect`);
  }
  const device = await request<DeviceInfo>("/device");
  for (const job of manifest.components.jobs) assert(device.jobs?.some(item => item.id === job.id), `Declared job not registered: ${job.id}`);
  checks.push("registered-declared-extension-catalogs-existing-and-future-sessions", "visible-agent-tool-catalogs-readable", "session-inspection-readable", "declared-job-catalog");
  if (manifest.runtime?.uiEntry) {
    const response = await fetch(`${base}/v1/packs/${manifest.id}/assets/${manifest.runtime.uiEntry}`, { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(10000) });
    assert(response.ok, "Declared UI asset is not served"); await response.arrayBuffer(); checks.push("declared-ui-asset-readable");
  }
  await stop(); checks.push("active-clean-shutdown");
  await start();
  assert.equal((await request<InstalledPack[]>("/packs")).find(pack => pack.id === manifest.id)?.lifecycle, "active");
  for (const session of [existing, future]) await request(`/sessions/${session.id}/agents/main`);
  checks.push("restart-restores-active-pack-and-sessions");
  await request(`/packs/${manifest.id}/deactivate`, "POST", {});
  const inactive = (await request<InstalledPack[]>("/packs")).find(pack => pack.id === manifest.id);
  assert.equal(inactive?.active, false); assert(["inactive", "draining"].includes(inactive?.lifecycle ?? ""));
  checks.push(`deactivation-${inactive!.lifecycle}`);
  await stop(); await start();
  const restored = (await request<InstalledPack[]>("/packs")).find(pack => pack.id === manifest.id);
  assert.equal(restored?.active, false); assert(["inactive", "draining"].includes(restored?.lifecycle ?? ""));
  checks.push("restart-preserves-deactivation-or-drain");
  await stop(); checks.push("final-shutdown");
  console.log(JSON.stringify({ version: 1, status: "passed", sha256: validation.sha256, checks, limitations: "Lifecycle/catalog smoke only. Validator invokes no jobs; on-demand managed-role tools are not exercised. No malware or security certification. Candidate output is untrusted." }));
} catch (error) {
  console.error(JSON.stringify({ version: 1, status: "failed", checks, error: error instanceof Error ? error.message : String(error), untrustedBackendOutput: childOutput }));
  if (child && child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
  process.exitCode = 1;
}
