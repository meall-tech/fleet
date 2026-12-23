import assert from "node:assert/strict";
import { spawn, execFileSync, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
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
test("release executable serves sessions, embedded UI and pack metadata without a checkout", async () => {
  const root = await mkdtemp(join(tmpdir(), "fleet-artifact-"));
  const children: ChildProcess[] = [];
  let logs = "";
  try {
    const binary = join(root, "fleet");
    await copyFile(resolve(process.env.FLEET_TEST_BINARY ?? join(repo, "dist/fleet-linux-x64")), binary);
    const bundle = join(root, "bundle");
    const manifestBytes = await readFile(join(repo, "packs/bundle.json"));
    const manifest = JSON.parse(manifestBytes.toString()) as { packs: { id: string; archive: string }[] };
    await mkdir(join(bundle, "packs"), { recursive: true });
    await writeFile(join(bundle, "packs/bundle.json"), manifestBytes);
    for (const pack of manifest.packs) {
      await mkdir(dirname(join(bundle, pack.archive)), { recursive: true });
      await copyFile(join(repo, pack.archive), join(bundle, pack.archive));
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
    const env = {
      HOME: root, PATH: "/usr/bin:/bin", FLEET_HOME: home,
      FLEET_START_DIRS: work, FLEET_PROVIDER: "faux", FLEET_TOKEN: token,
      FLEET_HOST: "127.0.0.1", FLEET_PORT: String(port), FLEET_PACK_BUNDLE_DIR: bundle,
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
    const packs = await client.request<{ id: string; bundled?: boolean }[]>("GET", "/v1/packs");
    for (const expected of manifest.packs) assert.equal(packs.find(pack => pack.id === expected.id)?.bundled, true, expected.id);
    const html = await (await fetch(hub + "/")).text();
    const asset = html.match(/(?:src|href)="\/?(assets\/[^" ]+\.js)"/)?.[1];
    assert.ok(asset, "embedded HTML must reference JavaScript");
    assert.equal((await fetch(hub + "/" + asset)).status, 200);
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
      assert.match(status?.message ?? "", /checkout|source|build files/i);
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
