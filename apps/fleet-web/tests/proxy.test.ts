import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer, type IncomingMessage, type ServerResponse, type Server } from "node:http";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import express from "express";
import type { NetworkRegistry } from "../../fleet-sdk/src/node/registry.js";
import type { DeviceMonitor } from "../apps/fleet-web-hub/src/monitor.js";
import { proxy } from "../apps/fleet-web-hub/src/proxy.js";

async function listen(server: Server): Promise<string> {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  return `http://127.0.0.1:${address.port}`;
}
async function fixture(handler: (req: IncomingMessage, res: ServerResponse) => void) {
  const upstream = createServer(handler);
  const url = await listen(upstream);
  const app = express();
  app.all("/api/devices/:id/v1/{*rest}", proxy(
    { get: () => ({ url, name: "Test core", token: "private-token" }) } as unknown as NetworkRegistry,
    { state: () => ({ status: "online" }), check: () => {} } as unknown as DeviceMonitor,
  ));
  const hub = createServer(app);
  const base = await listen(hub);
  return {
    base: `${base}/api/devices/test/v1/sessions/s/agents/1/artifacts/id/content`,
    close: async () => {
      await Promise.all([hub, upstream].map((server) => {
        const closed = Promise.withResolvers<void>();
        server.close((error) => error ? closed.reject(error) : closed.resolve());
        server.closeAllConnections();
        return closed.promise;
      }));
    },
  };
}

test("proxy preserves artifact range, conditional, disposition, security and HEAD/206/416 semantics", { timeout: 10000 }, async () => {
  const seen: { method?: string; range?: string; ifRange?: string }[] = [];
  const receivedHeaders: IncomingMessage["headers"][] = [];
  const security = {
    "content-type": "video/mp4", "accept-ranges": "bytes", etag: '"sha256-test"',
    "content-disposition": 'attachment; filename="safe.mp4"', "cache-control": "private, max-age=31536000, immutable",
    "content-security-policy": "default-src 'none'; sandbox; frame-ancestors 'self'",
    "x-content-type-options": "nosniff", "referrer-policy": "no-referrer", "cross-origin-resource-policy": "same-origin",
  };
  const f = await fixture((req, res) => {
    receivedHeaders.push(req.headers);
    seen.push({ method: req.method, range: req.headers.range, ifRange: req.headers["if-range"] as string | undefined });
    if (req.headers.range === "bytes=99-") res.writeHead(416, { ...security, "content-range": "bytes */8", "content-length": "0" }).end();
    else res.writeHead(206, { ...security, "content-range": "bytes 2-4/8", "content-length": "3" }).end(req.method === "HEAD" ? undefined : Buffer.from([0xff, 0x00, 0x80]));
  });
  try {
    for (const method of ["GET", "HEAD"]) {
      const response = await fetch(`${f.base}?download=1`, { method, headers: { range: "bytes=2-4", "if-range": '"sha256-test"' } });
      assert.equal(response.status, 206);
      for (const [name, value] of Object.entries(security)) assert.equal(response.headers.get(name), value, name);
      assert.equal(response.headers.get("content-length"), "3");
      assert.equal(response.headers.get("content-range"), "bytes 2-4/8");
      assert.deepEqual(Buffer.from(await response.arrayBuffer()), method === "HEAD" ? Buffer.alloc(0) : Buffer.from([0xff, 0x00, 0x80]));
    }
    const invalid = await fetch(f.base, { headers: { range: "bytes=99-", "if-range": '"sha256-test"' } });
    assert.equal(invalid.status, 416);
    assert.equal(invalid.headers.get("content-range"), "bytes */8");
    assert.equal((await invalid.arrayBuffer()).byteLength, 0);
    assert.deepEqual(seen, [
      { method: "GET", range: "bytes=2-4", ifRange: '"sha256-test"' },
      { method: "HEAD", range: "bytes=2-4", ifRange: '"sha256-test"' },
      { method: "GET", range: "bytes=99-", ifRange: '"sha256-test"' },
    ]);
    for (const headers of receivedHeaders) {
      assert.equal(headers.authorization, "Bearer private-token");
      assert.equal(headers["x-fleet-token"], "private-token");
      // Fetch appends identity for Range even when the proxy already requests it.
      assert.deepEqual(new Set(headers["accept-encoding"]?.split(/\s*,\s*/)), new Set(["identity"]));
    }
  } finally { await f.close(); }
});

test("proxy sends the first bytes before upstream completion and cancels its source on disconnect", { timeout: 10000 }, async () => {
  const disconnected = Promise.withResolvers<void>();
  const f = await fixture((_req, res) => {
    res.on("close", () => disconnected.resolve());
    res.writeHead(200, { "content-type": "application/octet-stream" });
    res.write(Buffer.from("first chunk"));
    // Deliberately do not end: a buffering proxy can never deliver this chunk.
  });
  const controller = new AbortController();
  try {
    const response = await fetch(f.base, { signal: controller.signal });
    const reader = response.body!.getReader();
    assert.equal(new TextDecoder().decode((await reader.read()).value), "first chunk");
    await reader.cancel();
    await disconnected.promise;
  } finally { controller.abort(); await f.close(); }
});

test("proxy does not follow redirects that could leak device credentials", { timeout: 10000 }, async () => {
  let requests = 0;
  const f = await fixture((_req, res) => {
    requests++;
    res.writeHead(302, { location: "http://127.0.0.1:1/steal", "content-length": "0" }).end();
  });
  try {
    const response = await fetch(f.base, { redirect: "manual" });
    assert.equal(response.status, 302);
    assert.equal(response.headers.get("location"), null);
    assert.equal(requests, 1);
  } finally { await f.close(); }
});

test("proxy applies backpressure instead of consuming a large unread source", { timeout: 10000 }, async () => {
  const chunk = Buffer.alloc(64 * 1024);
  const totalChunks = 1024;
  let sentChunks = 0;
  const stopped = Promise.withResolvers<void>();
  const f = await fixture((_req, res) => {
    res.on("close", () => stopped.resolve());
    res.writeHead(200, { "content-type": "video/mp4", "content-length": String(chunk.length * totalChunks) });
    const pump = () => {
      while (!res.destroyed && sentChunks < totalChunks) {
        sentChunks++;
        if (!res.write(chunk)) { res.once("drain", pump); return; }
      }
      if (!res.destroyed) res.end();
    };
    pump();
  });
  const controller = new AbortController();
  try {
    const response = await fetch(f.base, { signal: controller.signal });
    await delay(100);
    assert.ok(sentChunks < totalChunks, "an unread browser must not cause the whole file to be consumed");
    controller.abort();
    await assert.rejects(response.body!.getReader().read(), { name: "AbortError" });
    await stopped.promise;
  } finally { controller.abort(); await f.close(); }
});
