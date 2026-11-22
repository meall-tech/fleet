import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, realpath, rm, stat } from "node:fs/promises";
import { dirname } from "node:path";
import { tmpdir } from "node:os";
import { setImmediate } from "node:timers/promises";
import sharp from "sharp";
import { getCapabilities, setCapabilities } from "@earendil-works/pi-tui";
import { DpiClient } from "../../fleet-sdk/src/client.ts";
import type { ArtifactMetadata } from "../../fleet-sdk/src/artifacts.ts";
import { ArtifactCache, artifactId, artifactReferences, rasterPreview, saveArtifact, terminalText, type ArtifactTransport } from "../src/artifacts.ts";
import { createServer } from "node:http";

const id = "a".repeat(32);
function metadata(bytes: Buffer, extra: Partial<ArtifactMetadata> = {}): ArtifactMetadata {
  return { version: 1, id, sessionId: "session", agentId: 1, name: "capture.png", mimeType: "image/png", size: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex"), createdAt: Date.now(), presentation: "image", ...extra };
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

test("artifact references use the shared opaque URI contract and markdown tokens", () => {
  assert.equal(artifactId(id), id);
  assert.equal(artifactId(`fleet-artifact:${id}`), id);
  for (const invalid of ["../../secret", `https://core/${id}`, `fleet-artifact:${id}?token=secret`, "not-an-id", id.toUpperCase()]) assert.equal(artifactId(invalid), undefined);
  assert.deepEqual(artifactReferences(`![screen](fleet-artifact:${id}) [same](fleet-artifact:${id})\n\n\`![code](fleet-artifact:${"b".repeat(32)})\`\n\n![remote](https://example.test/a.png)`), [id]);
});

test("native PNG and real common raster conversion produce stable pi-tui images", async (t) => {
  const previous = getCapabilities();
  setCapabilities({ ...previous, images: "kitty" });
  t.after(() => setCapabilities(previous));
  for (const format of ["png", "jpeg", "gif", "webp", "avif"] as const) {
    const bytes = await sharp({ create: { width: 8, height: 5, channels: 3, background: "#aabbcc" } }).toFormat(format).toBuffer();
    const preview = await rasterPreview(bytes, `image/${format}`);
    const first = preview.image.render(80);
    assert.ok(first.some((line) => line.includes("\u001b_G")), format);
    assert.deepEqual(preview.image.render(80), first, "redraw retains image identity/transmission");
    assert.ok(preview.cost > 0 && preview.cost < 32 * 1024 * 1024);
  }
});

test("raster bounds and actual format reject active content and forged MIME", async () => {
  const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"><rect width="1" height="1"/></svg>');
  await assert.rejects(rasterPreview(svg, "image/svg+xml"), /Unsupported/);
  await assert.rejects(rasterPreview(svg, "image/png"), /declared raster/);
  await assert.rejects(rasterPreview(Buffer.alloc(12 * 1024 * 1024 + 1), "image/png"), /byte limit/);
  const huge = await sharp({ create: { width: 5000, height: 5000, channels: 3, background: "white" } }).png().toBuffer();
  await assert.rejects(rasterPreview(huge, "image/png"), /pixel limit/i);
});

test("unsupported terminals retain artifact metadata without fetching image bytes", async () => {
  const bytes = Buffer.from("not decoded in fallback mode");
  let opens = 0;
  const changed = deferred<void>();
  const cache = new ArtifactCache(() => changed.resolve(), () => false);
  cache.attach("core/session/1", { artifact: async () => metadata(bytes), openArtifact: async () => { opens++; throw new Error("must not fetch"); } });
  cache.request(id);
  cache.request(id);
  await changed.promise;
  assert.equal(opens, 0);
  assert.equal(cache.lookup(id)?.metadata?.sha256, metadata(bytes).sha256);
  assert.match(cache.lookup(id)!.state, /unavailable/);
  cache.detach();
});

test("agent/core switch aborts old bytes and never installs a late preview", async () => {
  const bytes = Buffer.from("old image");
  const response = deferred<Response>();
  const opened = deferred<void>();
  let signal: AbortSignal | undefined;
  let changes = 0;
  const cache = new ArtifactCache(() => changes++, () => true);
  cache.attach("core-a/session/1", { artifact: async () => metadata(bytes), openArtifact: async (_id, options) => { signal = options?.signal; opened.resolve(); return response.promise; } });
  cache.request(id);
  await opened.promise;
  cache.attach("core-b/session/2", { artifact: async () => { throw new Error("not requested"); }, openArtifact: async () => { throw new Error("not requested"); } });
  assert.equal(signal?.aborted, true);
  response.resolve(new Response(bytes));
  await setImmediate();
  assert.equal(changes, 0);
  assert.equal(cache.lookup(id), undefined);
  cache.detach();
});

test("sync handles captionless first-class artifacts, tool images, and markdown references", async () => {
  const bytes = Buffer.from("text");
  const meta = metadata(bytes, { mimeType: "text/plain", presentation: "text" });
  const calls: string[] = [];
  const cache = new ArtifactCache(() => {}, () => false);
  cache.attach("context", { artifact: async (value) => { calls.push(value); return meta; }, openArtifact: async () => { throw new Error("not an image"); } });
  cache.sync([
    { kind: "artifact", id: 1, artifact: meta },
    { kind: "tool", id: "tool", call: { callId: "tool", name: "capture", args: {}, status: "done", result: `[file](fleet-artifact:${id})`, images: [{ type: "image", mimeType: "image/png", data: "AA==" }] } },
  ]);
  await setImmediate();
  assert.deepEqual(calls, [id]);
  assert.match(cache.lookup(id, meta.sha256)!.state, /Save/);
  cache.detach();
});

test("preview admission is bounded and eviction is explicit rather than an endless loading claim", async () => {
  let calls = 0;
  const cache = new ArtifactCache(() => {}, () => false);
  cache.attach("context", { artifact: async (value) => { calls++; return metadata(Buffer.alloc(0), { id: value, presentation: "text" }); }, openArtifact: async () => { throw new Error("not requested"); } });
  for (let n = 0; n < 110; n++) cache.request(n.toString(16).padStart(32, "0"));
  await setImmediate();
  assert.equal(calls, 96);
  assert.match(cache.lookup("0".repeat(32))!.state, /evicted/);
  assert.match(cache.lookup((109).toString(16).padStart(32, "0"))!.state, /limit reached/);
  cache.detach();
});

test("save streams authenticated bytes to a private sanitized local file", async (t) => {
  const bytes = Buffer.from("private exact bytes\u0000\u00ff");
  const meta = metadata(bytes, { name: "../../capture;not-a-command.png" });
  const seen: string[] = [];
  const server = createServer((req, res) => {
    assert.equal(req.headers.authorization, "Bearer test-secret");
    seen.push(req.url!);
    if (req.url?.endsWith("/content")) res.end(bytes);
    else { res.setHeader("content-type", "application/json"); res.end(JSON.stringify(meta)); }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve())));
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const handle = new DpiClient(`http://127.0.0.1:${address.port}`, "test-secret").agent("session", 1);
  const path = await saveArtifact(handle, id, new AbortController().signal);
  t.after(() => rm(dirname(path), { recursive: true, force: true }));
  assert.deepEqual(await readFile(path), bytes);
  assert.equal((await stat(path)).mode & 0o777, 0o600);
  assert.equal((await stat(dirname(path))).mode & 0o777, 0o700);
  assert.equal(await realpath(dirname(dirname(path))), await realpath(tmpdir()), "download remains inside a new private local temporary directory");
  assert.ok(seen.every((url) => !url.includes("test-secret")));
});

test("save rejects corrupted bytes and cancellation", async () => {
  const signal = new AbortController();
  const meta = metadata(Buffer.from("expected"));
  const handle: ArtifactTransport = { artifact: async () => meta, openArtifact: async () => new Response("tampered") };
  await assert.rejects(saveArtifact(handle, id, signal.signal), /integrity|declared size/);
  signal.abort();
  await assert.rejects(saveArtifact(handle, id, signal.signal), /abort/i);
});

test("candidate output cannot inject terminal commands or misleading bidi display", () => {
  const text = terminalText("line\n\x1b]8;;https://evil\x07click\x1b]8;;\x07\u202ehash");
  assert.ok(!/[\x1b\x07\u202e]/.test(text));
  assert.match(text, /line\n/);
  assert.match(text, /\\u001b/);
});
