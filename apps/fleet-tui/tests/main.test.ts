import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { once } from "node:events";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { NetworkRegistry } from "../../fleet-sdk/src/node/registry.ts";

for (const ref of ["workstation", "workstation:triage", "workstation:triage:alt-path"])
  test(`startup resolves the registry device in ${ref}`, async () => {
    const home = await mkdtemp(join(tmpdir(), "fleet-tui-main-"));
    await writeFile(join(home, "network.yaml"), "devices: {}\n");
    const requests: { path: string | undefined; authorization: string | undefined }[] = [];
    const token = "fleet-test-token".repeat(3);
    const server = createServer((req, res) => {
      requests.push({ path: req.url, authorization: req.headers.authorization });
      // Stop before interactive startup: this test covers registry lookup and the auth probe.
      res.writeHead(401, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: { code: "unauthorized", message: "Test token rejected" } }));
    });
    try {
      const listening = once(server, "listening");
      server.listen(0, "127.0.0.1");
      await listening;
      const address = server.address();
      assert.ok(address && typeof address !== "string");
      const registry = new NetworkRegistry(join(home, "network.sqlite"));
      try {
        registry.upsert({ id: "workstation", name: "Workstation", kind: "url", url: `http://127.0.0.1:${address.port}`, token, source: "ui" });
      } finally {
        registry.db.close();
      }
      const child = spawn(process.execPath, ["--import", "tsx", "src/main.ts", ref], {
        cwd: resolve(import.meta.dirname, ".."),
        env: { ...process.env, FLEET_HOME: home, FLEET_URL: "", FLEET_DEVICE: "", FLEET_NETWORK_FILE: join(home, "network.yaml") },
        stdio: ["ignore", "pipe", "pipe"],
        timeout: 15_000,
      });
      let stderr = "";
      child.stderr.setEncoding("utf8").on("data", (chunk: string) => { stderr += chunk; });
      const [code] = await once(child, "close");
      assert.equal(code, 1, stderr);
      assert.match(stderr, /workstation: token rejected/);
      assert.deepEqual(requests, [{ path: "/v1/device", authorization: `Bearer ${token}` }]);
    } finally {
      await new Promise<void>((resolve, reject) => {
        server.close((error) => error ? reject(error) : resolve());
      });
      await rm(home, { recursive: true, force: true });
    }
  });
