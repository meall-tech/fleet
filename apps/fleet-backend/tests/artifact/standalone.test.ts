import assert from "node:assert/strict";
import { spawn, execFileSync, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { chmod, copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { readPackArchive } from "../../src/pack-validation.js";
import { setTimeout as delay } from "node:timers/promises";
import test from "node:test";
import { DpiClient } from "../../../fleet-sdk/src/client.js";

const repo = fileURLToPath(new URL("../../../..", import.meta.url));
async function freePort(): Promise<number> {
  const server = createServer().listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const closed = Promise.withResolvers<void>();
  server.close(error => error ? closed.reject(error) : closed.resolve());
  await closed.promise;
  return address.port;
}
async function until(check: () => Promise<boolean>, description: string) {
  const deadline = Date.now() + 10_000;
  do {
    if (await check()) return;
    await delay(25);
  } while (Date.now() < deadline);
  assert.fail(`Timed out: ${description}`);
}

// Unlike the compiled Store harness, this runs the exact distribution artifact,
// copied out of the checkout. The runner supplies data; the executable has no
// repository cwd, node_modules, real credentials or real network device tools.
for (const bundleMode of ["override", "embedded"] as const) {
test(`release executable serves sessions, embedded UI and ${bundleMode} pack metadata without a checkout`, async () => {
  const root = await mkdtemp(join(tmpdir(), "fleet-artifact-"));
  const children: ChildProcess[] = [];
  let logs = "";
  try {
    const binary = join(root, "fleet");
    await copyFile(resolve(process.env.FLEET_TEST_BINARY ?? join(repo, "dist/fleet-linux-x64")), binary);
    const bundle = join(root, "bundle");
    const manifestBytes = await readFile(join(repo, "packs/bundle.json"));
    const manifest = JSON.parse(manifestBytes.toString()) as { packs: { id: string; archive: string }[] };
    if (bundleMode === "override") {
      await mkdir(join(bundle, "packs"), { recursive: true });
      await writeFile(join(bundle, "packs/bundle.json"), manifestBytes);
      for (const pack of manifest.packs) {
        await mkdir(dirname(join(bundle, pack.archive)), { recursive: true });
        await copyFile(join(repo, pack.archive), join(bundle, pack.archive));
      }
    }
    const home = join(root, "home");
    const work = join(root, "work");
    await mkdir(work);
    const network = join(root, "fleet-network.yaml");
    await writeFile(network, "devices: {}\n");
    const port = await freePort();
    const hubPort = await freePort();
    const token = "isolated-artifact-test-token-not-real-credentials";
    const key = "a".repeat(64);
    const tools = join(root, "tools");
    await mkdir(tools);
    for (const command of ["docker", "ssh"]) {
      const file = join(tools, command);
      await writeFile(file, "#!/bin/sh\necho 'isolated artifact test: provider unavailable' >&2\nexit 1\n");
      await chmod(file, 0o755);
    }
    const env = {
      HOME: root, PATH: `${tools}:/usr/bin:/bin`, FLEET_HOME: home,
      FLEET_START_DIRS: work, FLEET_PROVIDER: "faux", FLEET_TOKEN: token,
      FLEET_HOST: "127.0.0.1", FLEET_PORT: String(port),
      ...(bundleMode === "override" ? { FLEET_PACK_BUNDLE_DIR: bundle } : {}),
      FLEET_HUB_HOST: "127.0.0.1", FLEET_HUB_PORT: String(hubPort),
      FLEET_NETWORK_FILE: network, FLEET_HUB_OPERATOR_KEY: key,
    };
    const version = execFileSync(binary, ["--version"], { cwd: root, env, encoding: "utf8" }).match(/^fleet (\S+)/)?.[1];
    assert.ok(version);
    for (const command of ["serve", "ui"]) {
      const child = spawn(binary, [command], { cwd: root, env, stdio: ["ignore", "pipe", "pipe"] });
      children.push(child);
      child.stdout!.on("data", data => { logs += data; });
      child.stderr!.on("data", data => { logs += data; });
    }
    const base = `http://127.0.0.1:${port}`;
    const hub = `http://127.0.0.1:${hubPort}`;
    await until(async () => {
      try { return (await fetch(base + "/healthz")).ok && (await fetch(hub + "/healthz")).ok; }
      catch { return false; }
    }, "binary startup");
    assert.deepEqual(await (await fetch(base + "/healthz")).json(), { ok: true, version });
    const client = new DpiClient(base, token);
    const session = await client.createSession({ name: "Standalone", cwd: work, model: { provider: "faux", modelId: "echo" } });
    const result = await client.agent(session.id, "main").send("artifact test", "followUp", "artifact-test", 5_000);
    assert.ok(result.status === "done");
    assert.equal(result.answer.text, "Echo: artifact test");
    // With no boot-time bundle override, install archives through the public
    // API. Classification must still come from the executable's embedded
    // canonical manifest, not a manifest in its working directory.
    if (bundleMode === "embedded") {
      for (const pack of manifest.packs) {
        await client.installPack(new Uint8Array(await readFile(join(repo, pack.archive))));
      }
    }
    const packs = await client.request<{ id: string; bundled?: boolean }[]>("GET", "/v1/packs");
    for (const expected of manifest.packs) assert.equal(packs.find(pack => pack.id === expected.id)?.bundled, true, expected.id);
    let asset: string | undefined;
    await until(async () => {
      const response = await fetch(hub + "/");
      const html = await response.text();
      if (!asset && !logs.includes("Frontend response:")) logs += `\nFrontend response: ${response.status} ${html}\n`;
      asset = html.match(/(?:src|href)="\/?(assets\/[^" ]+\.js)"/)?.[1];
      return Boolean(asset);
    }, "embedded frontend ready");
    assert.ok(asset, "embedded HTML must reference JavaScript");
    const script = await fetch(hub + "/" + asset);
    assert.equal(script.status, 200);
    assert.match(script.headers.get("content-type") ?? "", /javascript/);
    const scriptBody = await script.text();
    assert.ok(scriptBody.length > 100, "embedded JavaScript must not be empty");
    assert.doesNotMatch(scriptBody, /^\s*<!doctype html/i, "asset route must not fall back to HTML");
    for (const privatePath of ["/src/main.ts", "/apps/fleet-backend/src/main.ts", "/fleet-sources/apps/fleet-backend/src/main.ts"]) {
      const response = await fetch(hub + privatePath);
      assert.ok(response.status === 404 || (response.headers.get("content-type") ?? "").includes("text/html"), `${privatePath} must not expose embedded sources`);
      assert.doesNotMatch(await response.text(), /from ["'].*(?:store|express|pi-durable)/);
    }
    const post = (path: string, body: unknown) => fetch(`${hub}/api/network/management/${path}`, {
      method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${key}`, origin: hub }, body: JSON.stringify(body),
    });
    for (const [index, kind] of ["docker", "exe-dev"].entries()) {
      const operation = String(index).repeat(36);
      const response = await post("provision", { operation, id: `missing-${kind}`, kind });
      assert.equal(response.status, 202);
      let status: { state: string; definitionSaved: boolean; message?: string } | undefined;
      await until(async () => {
        status = await (await post("provision-status", { operation })).json() as typeof status;
        return status?.state === "failed";
      }, `${kind} checkout preflight`);
      assert.equal(status?.definitionSaved, false);
      assert.match(status?.message ?? "", /Docker access|exe.dev access/i);
      assert.equal(await readFile(network, "utf8"), "devices: {}\n");
    }
  } catch (error) {
    throw new Error(`Standalone artifact failed. Binary output:\n${logs}`, { cause: error });
  } finally {
    await Promise.all(children.map(async child => {
      if (child.exitCode !== null || child.signalCode !== null) return;
      const exited = once(child, "exit");
      child.kill("SIGTERM");
      await exited;
    }));
    await rm(root, { recursive: true, force: true });
  }
});

}

// Exercise the compiled Bun builder, then load its output in Node: successful
// compilation alone does not establish CommonJS interoperability at runtime.
test("release pack builder bundles a CommonJS dependency into Node-loadable output", async () => {
  const root = await mkdtemp(join(tmpdir(), "fleet-artifact-cjs-"));
  try {
    const source = join(root, "source");
    const dependency = join(source, "node_modules/local-cjs");
    await mkdir(join(source, "backend"), { recursive: true });
    await mkdir(dependency, { recursive: true });
    await writeFile(join(dependency, "package.json"), JSON.stringify({ name: "local-cjs", version: "1.0.0", main: "index.cjs" }));
    await writeFile(join(dependency, "index.cjs"), 'const path = require("node:path"); module.exports = { value: path.basename("/a/commonjs") };');
    await writeFile(join(source, "backend/index.ts"), 'import dep from "local-cjs"; export const value = dep.value; export function register() { return {}; }');
    await writeFile(join(source, "fleet-pack.json"), JSON.stringify({
      schemaVersion: 1, id: "binary-cjs", version: "1.0.0", title: "CommonJS test", description: "Dependency integration test", activation: "core",
      compatibility: { sdk: 1, fleetApi: { min: 1, max: 1 }, piDurable: ">=1.12.0 <1.13.0" },
      runtime: { backendEntry: "backend/index.mjs" }, components: { extensions: [], tools: [], jobs: [], ui: [], triggers: [] },
    }));
    const binary = resolve(process.env.FLEET_TEST_BINARY ?? join(repo, "dist/fleet-linux-x64"));
    const built = JSON.parse(execFileSync(binary, ["pack", "build", source, "--json"], {
      cwd: root, encoding: "utf8", env: { HOME: root, FLEET_HOME: join(root, "home"), PATH: "/nonexistent" }, timeout: 15_000,
    }));
    assert.equal(built.validation.static.status, "passed");
    const files = readPackArchive(await readFile(built.path));
    const output = join(root, "isolated.mjs");
    await writeFile(output, files.get("backend/index.mjs")!);
    await rm(source, { recursive: true });
    const loaded = await import(pathToFileURL(output).href);
    assert.equal(loaded.value, "commonjs");
    assert.equal(typeof loaded.register, "function");
  } finally { await rm(root, { recursive: true, force: true }); }
});
