import assert from "node:assert/strict";
import { test } from "node:test";
import { chmod, mkdtemp, readFile, rm, stat, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { WebSocket } from "ws";
import { privateToken, startBridge, type BrowserBridge } from "../src/bridge.js";
import { connectBridge } from "../../../packs/browser/backend/cdp.js";
import { BrowserManager, navigate, inspect, screenshot, pdf, download } from "../../../packs/browser/backend/browser.js";
import { createServer } from "node:http";

test("token file is durable, private and never follows symlinks", async () => {
  const directory = await mkdtemp(join(tmpdir(), "fleet-bridge-token-"));
  try {
    const path = join(directory, "token");
    const token = await privateToken(path); assert.match(token, /^[a-f0-9]{64}$/);
    assert.equal(await privateToken(path), token); assert.equal((await stat(path)).mode & 0o777, 0o600);
    await symlink(path, join(directory, "linked")); await assert.rejects(privateToken(join(directory, "linked")));
    await chmod(path, 0o644); await assert.rejects(privateToken(path), /0600/);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test("bridge refuses implicit profile authority and insecure remote binding", async () => {
  await assert.rejects(startBridge({ profile: "/tmp/unused", consentProfile: false, tokenFile: "/tmp/unused-token" }), /consent-profile/);
  await assert.rejects(startBridge({ profile: "/tmp/unused", consentProfile: true, tokenFile: "/tmp/unused-token", bind: "0.0.0.0" }), /allow-network/);
});

// Real browser and real authenticated HTTP + WebSocket transport, not mocked CDP.
test("authenticated companion controls only the consented browser and transfers real captures/downloads", { timeout: 120_000 }, async () => {
  const directory = await mkdtemp(join(tmpdir(), "fleet-bridge-real-"));
  const fixture = createServer((request, response) => {
    if (request.url === "/file") {
      if (!request.headers.cookie?.includes("bridge=authorized")) { response.writeHead(403); response.end(); return; }
      response.setHeader("content-type", "application/octet-stream"); response.end("real remote browser bytes"); return;
    }
    response.setHeader("content-type", "text/html"); response.setHeader("set-cookie", "bridge=authorized; Path=/"); response.end("<!doctype html><title>Remote authorized fixture</title><h1>Remote browser</h1>");
  });
  const listening = Promise.withResolvers<void>(); fixture.listen(0, "127.0.0.1", listening.resolve); await listening.promise;
  const address = fixture.address(); assert(address && typeof address !== "string");
  let bridge: BrowserBridge | undefined;
  let manager: BrowserManager | undefined;
  try {
    bridge = await startBridge({ profile: join(directory, "consented-profile"), consentProfile: true, tokenFile: join(directory, "token"), port: 0, headless: true, executable: process.env.FLEET_CHROMIUM, noSandbox: process.getuid?.() === 0 });
    const token = (await readFile(bridge.tokenFile, "utf8")).trim();
    assert.equal((await fetch(`${bridge.origin}/json/version`)).status, 401);
    assert.equal((await fetch(`${bridge.origin}/json/version?token=${token}`)).status, 401);
    const discovery = await fetch(`${bridge.origin}/json/version`, { headers: { authorization: `Bearer ${token}` } }); assert.equal(discovery.status, 200);
    assert.equal(discovery.headers.get("cache-control"), "no-store");
    assert.equal((await fetch(`${bridge.origin}/json/version`, { headers: { authorization: `Bearer ${token}`, origin: "https://untrusted.example" } })).status, 401);
    await assert.rejects(connectBridge(bridge.origin, "0".repeat(64)), /authentication/);
    const denied = new WebSocket(`${bridge.origin.replace(/^http/, "ws")}/cdp`);
    const rejected = Promise.withResolvers<number>();
    denied.once("unexpected-response", (_request, response) => { response.resume(); rejected.resolve(response.statusCode ?? 0); denied.terminate(); });
    denied.on("error", () => undefined);
    assert.equal(await rejected.promise, 401);
    manager = new BrowserManager(join(directory, "fleet-side"), { endpoint: bridge.origin, token });
    await manager.run("paired-agent", async (page) => {
      await navigate(page, `http://127.0.0.1:${address.port}`);
      assert.match(String(await inspect(page)), /Remote authorized fixture/);
      const image = await screenshot(page); assert.equal(image.subarray(1, 4).toString(), "PNG");
      assert.equal((await pdf(page)).subarray(0, 5).toString(), "%PDF-");
      assert.equal(await download(page, `http://127.0.0.1:${address.port}/file`, directory, async (path) => (await readFile(path)).toString()), "real remote browser bytes");
    });
    assert.equal(manager.status().mode, "paired");
    // The Fleet side never creates a managed profile while paired.
    await assert.rejects(stat(join(directory, "fleet-side", "profiles")), { code: "ENOENT" });
  } finally {
    await manager?.close(); await bridge?.close();
    const closed = Promise.withResolvers<void>(); fixture.close(() => closed.resolve()); fixture.closeAllConnections(); await closed.promise;
    await rm(directory, { recursive: true, force: true });
  }
});
