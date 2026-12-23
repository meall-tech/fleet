// Compiled by oauth.test.ts. Import the production Store so the binary must
// use Fleet's real provider registration, auth resolution, and SQLite storage.
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { OAuthCredential } from "@earendil-works/pi-ai";
import { SqliteCredentialStore } from "../../src/credential-store.js";
import { Store } from "../../src/store.js";
import { createServer, type Server } from "node:http";
import { once } from "node:events";
import express from "express";
import { v1 } from "../../src/routes.js";
import { bundledPackIds } from "../../src/pack-bundle.js";

function crc32(data: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of data) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/** AWS event-stream wire format, including both CRCs checked by the real SDK. */
function bedrockEvent(type: string, value: unknown): Buffer {
  const headers = Buffer.concat(Object.entries({
    ":message-type": "event", ":event-type": type, ":content-type": "application/json",
  }).map(([name, value]) => {
    const key = Buffer.from(name), text = Buffer.from(value);
    const header = Buffer.alloc(1 + key.length + 3 + text.length);
    header[0] = key.length;
    key.copy(header, 1);
    header[1 + key.length] = 7; // string header
    header.writeUInt16BE(text.length, 2 + key.length);
    text.copy(header, 4 + key.length);
    return header;
  }));
  const payload = Buffer.from(JSON.stringify(value));
  const frame = Buffer.alloc(16 + headers.length + payload.length);
  frame.writeUInt32BE(frame.length, 0);
  frame.writeUInt32BE(headers.length, 4);
  frame.writeUInt32BE(crc32(frame.subarray(0, 8)), 8);
  headers.copy(frame, 12);
  payload.copy(frame, 12 + headers.length);
  frame.writeUInt32BE(crc32(frame.subarray(0, -4)), frame.length - 4);
  return frame;
}

/** One stored ZIP entry: real PackRegistry installation without a checkout fixture. */
function packArchive(id: string): Buffer {
  const name = Buffer.from("fleet-pack.json");
  const body = Buffer.from(JSON.stringify({
    schemaVersion: 1, compatibility: { sdk: 1, fleetApi: { min: 1, max: 1 }, piDurable: "^1.0.3" },
    id, version: "1.0.0", title: id, description: `Binary fixture ${id}`, activation: "core",
    components: { extensions: [], tools: [], jobs: [], ui: [], triggers: [] },
  }));
  const local = Buffer.alloc(30), central = Buffer.alloc(46), end = Buffer.alloc(22);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(20, 4);
  local.writeUInt32LE(crc32(body), 14);
  local.writeUInt32LE(body.length, 18);
  local.writeUInt32LE(body.length, 22);
  local.writeUInt16LE(name.length, 26);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt16LE(20, 4);
  central.writeUInt16LE(20, 6);
  central.writeUInt32LE(crc32(body), 16);
  central.writeUInt32LE(body.length, 20);
  central.writeUInt32LE(body.length, 24);
  central.writeUInt16LE(name.length, 28);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(1, 8);
  end.writeUInt16LE(1, 10);
  end.writeUInt32LE(central.length + name.length, 12);
  end.writeUInt32LE(local.length + name.length + body.length, 16);
  return Buffer.concat([local, name, body, central, name, end]);
}

async function listen(server: Server): Promise<string> {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  return `http://127.0.0.1:${address.port}`;
}

async function close(server: Server): Promise<void> {
  const { promise, resolve, reject } = Promise.withResolvers<void>();
  server.closeAllConnections();
  server.close((error) => error ? reject(error) : resolve());
  await promise;
}

const scenario = process.argv[2];
assert.ok(process.versions.bun, "the regression must run inside the compiled Bun binary");
const root = await mkdtemp(join(tmpdir(), "fleet-oauth-data-"));
const dataDir = join(root, "data");
const credentialPath = join(dataDir, "auth", "credentials.sqlite");
const original: OAuthCredential = {
  type: "oauth",
  access: "old-access",
  refresh: "old-refresh",
  expires: Date.now() + (scenario === "fresh" ? 3_600_000 : scenario === "near-expiry" ? 60_000 : -60_000),
};
// Only the OAuth endpoint is substituted. The real provider parses the token,
// derives request auth and persists the rotated credential under its real lock.
const payload = Buffer.from(JSON.stringify({
  "https://api.openai.com/auth": { chatgpt_account_id: "binary-test-account" },
})).toString("base64");
const access = `header.${payload}.signature`;
let requests = 0;
let failRefresh = scenario === "failed-refresh";
const nativeFetch = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  requests++;
  const url = input instanceof Request ? input.url : String(input);
  assert.equal(init?.method, "POST");
  if (scenario === "login") {
    assert.equal(url, "https://auth.openai.com/api/accounts/deviceauth/usercode");
    assert.ok(JSON.parse(String(init?.body)).client_id);
    return new Response("offline login rejection", { status: 503 });
  }
  assert.equal(url, "https://auth.openai.com/oauth/token");
  const form = new URLSearchParams(String(init?.body));
  assert.equal(form.get("grant_type"), "refresh_token");
  assert.equal(form.get("refresh_token"), original.refresh);
  if (failRefresh) return new Response("offline refresh rejection", { status: 401 });
  return Response.json({ access_token: access, refresh_token: "rotated-refresh", expires_in: 3600 });
};

let store: Store | undefined;
const credentials = new SqliteCredentialStore(credentialPath);
try {
  const bedrock = scenario === "bedrock" || scenario === "bedrock-error";
  const metadata = scenario === "pack-metadata";
  if (!bedrock && !metadata && scenario !== "login") await credentials.modify("openai-codex", async () => original);
  store = await Store.open({ dataDir, startDirs: [join(root, "work")], name: "oauth-binary", provider: bedrock ? "amazon-bedrock" : metadata ? "faux" : "openai-codex" });
  if (bedrock) {
    // Loopback only. Force HTTP/1 for the Node mock; skip-auth injects SDK dummy
    // keys, avoiding external credential sources while using the real transport.
    await credentials.modify("amazon-bedrock", async () => ({
      type: "api_key",
      key: "binary-dummy-token",
      env: { AWS_BEDROCK_SKIP_AUTH: "1", AWS_BEDROCK_FORCE_HTTP1: "1", AWS_REGION: "us-east-1" },
    }));
    let inferenceRequests = 0;
    let requestBody = "";
    let requestPath = "";
    const endpoint = createServer(async (req, res) => {
      inferenceRequests++;
      requestPath = req.url ?? "";
      for await (const chunk of req) requestBody += chunk;
      if (scenario === "bedrock-error") {
        res.writeHead(400, { "content-type": "application/json", "x-amzn-errortype": "ValidationException" });
        res.end(JSON.stringify({ message: "deterministic Bedrock rejection" }));
        return;
      }
      res.writeHead(200, { "content-type": "application/vnd.amazon.eventstream" });
      res.end(Buffer.concat([
        bedrockEvent("messageStart", { role: "assistant" }),
        bedrockEvent("contentBlockDelta", { contentBlockIndex: 0, delta: { text: "bundled Bedrock works" } }),
        bedrockEvent("contentBlockStop", { contentBlockIndex: 0 }),
        bedrockEvent("messageStop", { stopReason: "end_turn" }),
        bedrockEvent("metadata", { usage: { inputTokens: 3, outputTokens: 4, totalTokens: 7 }, metrics: { latencyMs: 1 } }),
      ]));
    });
    try {
      const baseUrl = await listen(endpoint);
      const catalogModel = store.models.getModels("amazon-bedrock")[0];
      assert.ok(catalogModel);
      const result = await store.models.complete({ ...catalogModel, baseUrl }, {
        messages: [{ role: "user", content: "binary inference", timestamp: Date.now() }],
      }, { signal: AbortSignal.timeout(5_000), maxTokens: 16, cacheRetention: "none" });
      assert.equal(inferenceRequests, 1, result.errorMessage ?? "Bedrock request must reach the endpoint");
      assert.equal(requestPath, `/model/${encodeURIComponent(catalogModel.id)}/converse-stream`);
      assert.deepEqual(JSON.parse(requestBody).messages, [{ role: "user", content: [{ text: "binary inference" }] }]);
      if (scenario === "bedrock-error") {
        assert.equal(result.stopReason, "error");
        assert.match(result.errorMessage ?? "", /deterministic Bedrock rejection/);
      } else {
        assert.equal(result.stopReason, "stop", result.errorMessage ?? "Bedrock inference must complete");
        assert.deepEqual(result.content, [{ type: "text", text: "bundled Bedrock works" }]);
        assert.equal(result.usage.input, 3);
        assert.equal(result.usage.output, 4);
      }
    } finally {
      await close(endpoint);
    }
    assert.equal(requests, 0, "Bedrock must not use OAuth or global fetch");
  } else if (metadata) {
    globalThis.fetch = nativeFetch;
    // An operator-supplied bundle does not redefine which packs Fleet ships.
    process.env.FLEET_PACK_BUNDLE_DIR = join(root, "missing-custom-bundle");
    assert.deepEqual([...(await bundledPackIds())].sort(), [
      "fleet-agent-safety", "fleet-browser", "fleet-kanban", "fleet-proactive-ops", "fleet-project-github-issues",
    ]);
    await store.packs.install(packArchive("fleet-kanban"));
    await store.packs.install(packArchive("operator-pack"));
    const app = express();
    app.use("/v1", v1(store));
    const server = createServer(app);
    try {
      const base = await listen(server);
      const response = await fetch(`${base}/v1/packs`);
      assert.equal(response.status, 200);
      const listed = await response.json() as Array<{ id: string; bundled?: boolean }>;
      assert.equal(listed.find((pack) => pack.id === "operator-pack")?.bundled, undefined);
      assert.deepEqual(listed, store.packs.list().map((pack) =>
        pack.id === "fleet-kanban" ? { ...pack, bundled: true } : pack));
    } finally {
      await close(server);
    }
  } else if (scenario === "login") {
    await assert.rejects(store.models.login("openai-codex", "oauth", {
      signal: AbortSignal.timeout(5_000),
      prompt: async () => "device_code",
      notify: () => {},
    }), /OpenAI Codex device code request failed with status 503: offline login rejection/);
    assert.equal(requests, 1);
    assert.equal(await credentials.read("openai-codex"), undefined);
  } else {
    if (failRefresh) {
      await assert.rejects(store.models.getAuth("openai-codex"), (error: unknown) => {
        assert.ok(error instanceof Error);
        assert.match(error.message, /OAuth refresh failed for openai-codex/);
        assert.ok(error.cause instanceof Error);
        assert.match(error.cause.message, /OpenAI Codex token refresh failed \(401\): offline refresh rejection/);
        return true;
      });
      assert.deepEqual(await credentials.read("openai-codex"), original, "failed refresh must preserve the credential for retry");
      failRefresh = false;
    }
    const auth = await store.models.getAuth("openai-codex");
    assert.equal(auth?.auth.apiKey, scenario === "fresh" ? original.access : access);
    if (scenario === "fresh") {
      assert.equal(requests, 0, "valid tokens must not refresh");
      assert.deepEqual(await credentials.read("openai-codex"), original);
    } else {
      const saved = await credentials.read("openai-codex");
      assert.ok(saved?.type === "oauth");
      assert.equal(saved?.access, access);
      assert.equal(saved?.refresh, "rotated-refresh");
      assert.equal(saved?.accountId, "binary-test-account");
      assert.ok(typeof saved?.expires === "number" && saved.expires > Date.now() + 3_500_000);
      assert.equal(requests, scenario === "failed-refresh" ? 2 : 1);
      // A second request uses the new token without another refresh.
      assert.deepEqual(await store.models.getAuth("openai-codex"), auth);
      assert.equal(requests, scenario === "failed-refresh" ? 2 : 1);
    }
  }
} finally {
  await store?.close();
  credentials.close();
  await rm(root, { recursive: true, force: true });
}
