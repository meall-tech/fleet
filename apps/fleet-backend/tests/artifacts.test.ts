import assert from "node:assert/strict";
import { test } from "node:test";
import { createHash } from "node:crypto";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import { mkdtemp, mkdir, open, readFile, rm, symlink, link, writeFile, type FileHandle } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import express, { Router } from "express";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/chord/context";
import { createModels } from "@earendil-works/pi-ai/models";
import { Harness, createRegistry } from "@earendil-works/pi-durable";
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";
import { ArtifactStore, Artifacts } from "../src/artifacts.js";
import { mountArtifactRoutes, artifactRange } from "../src/artifact-routes.js";
import { errorMiddleware } from "../src/errors.js";
import type { ArtifactMetadata } from "../../fleet-sdk/src/artifacts.js";

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), "fleet-artifact-"));
  const session = join(root, "session"), cwd = join(root, "work");
  await mkdir(session); await mkdir(cwd);
  const open = async () => Harness.open(await openNodeSqliteStorage(join(session, "agent.sqlite")), {
    models: createModels(), registry: createRegistry(),
    conversationCreated: async (tx, c) => { await tx.doc(Artifacts, c.id); },
  }, ctx);
  const harness = await open();
  const conversation = await harness.root(ctx);
  const store = new ArtifactStore(session);
  const input = { sessionId: "session", agentId: conversation.id, cwd, receiptKey: "one" };
  return { root, session, cwd, harness, conversation, store, input, open };
}
async function bytes(store: ArtifactStore, artifact: ArtifactMetadata) {
  const chunks: Buffer[] = [];
  for await (const chunk of await store.open(artifact)) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks);
}

test("generated raster bytes retain dimensions and immutable content after the caller mutates its buffer", async () => {
  const f = await fixture();
  try {
    const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=", "base64");
    const expected = Buffer.from(png);
    const artifact = await f.store.publish(f.harness, { ...f.input, bytes: png, name: "pixel.png" }, ctx);
    png.fill(0);
    assert.equal(artifact.mimeType, "image/png"); assert.equal(artifact.width, 1); assert.equal(artifact.height, 1);
    assert.deepEqual(await bytes(f.store, artifact), expected);
    const empty = await f.store.publish(f.harness, { ...f.input, bytes: new Uint8Array(), name: "empty.txt", receiptKey: "empty" }, ctx);
    assert.equal(empty.size, 0); assert.equal((await bytes(f.store, empty)).length, 0);
  } finally { await f.harness.close(ctx); await rm(f.root, { recursive: true, force: true }); }
});

test("snapshots real bytes, atomically publishes a single entry, and replays across source changes and restart", async () => {
  const f = await fixture();
  let harness = f.harness;
  try {
    const original = Buffer.from("immutable report\n".repeat(10000));
    await writeFile(join(f.cwd, "report.txt"), original);
    const [artifact, replay] = await Promise.all([
      f.store.publish(harness, { ...f.input, path: "report.txt", caption: "A report" }, ctx),
      f.store.publish(harness, { ...f.input, path: "report.txt" }, ctx),
    ]);
    assert.equal(artifact.id, replay.id);
    assert.equal(artifact.sha256, createHash("sha256").update(original).digest("hex"));
    assert.equal(artifact.presentation, "text");
    assert.deepEqual(await bytes(f.store, artifact), original);
    await writeFile(join(f.cwd, "report.txt"), "changed");
    assert.deepEqual(await bytes(f.store, artifact), original);
    const entries = await f.conversation.entries({}, 100, undefined, ctx);
    assert.equal(entries.items.filter((entry) => entry.kind === "fleet.artifact").length, 1);
    assert.equal(JSON.stringify(entries.items).includes(f.cwd), false);
    assert.equal((await readFile(join(f.session, "artifacts", "blobs", artifact.id))).length, original.length);
    await harness.close(ctx);
    harness = await f.open();
    const recovered = new ArtifactStore(f.session);
    assert.deepEqual(await recovered.publish(harness, { ...f.input, path: "missing.txt" }, ctx), artifact);
    assert.deepEqual(await bytes(recovered, artifact), original);
  } finally { await harness.close(ctx); await rm(f.root, { recursive: true, force: true }); }
});

test("fork-asOf visibility includes only artifacts already published; siblings and other sessions are denied", async () => {
  const f = await fixture();
  try {
    const before = await f.harness.commit((tx) => tx.appendEntry(f.conversation.id, { kind: "test.boundary" }), ctx);
    const first = await f.store.publish(f.harness, { ...f.input, bytes: Buffer.from("first") }, ctx);
    const entries = await f.conversation.entries({}, 100, undefined, ctx);
    const publication = entries.items.find((entry) => entry.kind === "fleet.artifact")!;
    const oldFork = await f.conversation.fork(before.id, { ownership: { kind: "ownerless" } }, ctx);
    const inherited = await f.conversation.fork(publication.id, { ownership: { kind: "ownerless" } }, ctx);
    const second = await f.store.publish(f.harness, { ...f.input, bytes: Buffer.from("second"), receiptKey: "two" }, ctx);
    assert.equal((await f.store.metadata(f.harness, "session", inherited.id, first.id, ctx)).id, first.id);
    await assert.rejects(() => f.store.metadata(f.harness, "session", oldFork.id, first.id, ctx), /not found/);
    await assert.rejects(() => f.store.metadata(f.harness, "session", inherited.id, second.id, ctx), /not found/);
    const sibling = await f.harness.createConversation({ ownership: { kind: "ownerless" } }, ctx);
    await assert.rejects(() => f.store.metadata(f.harness, "session", sibling.id, first.id, ctx), /not found/);
    await assert.rejects(() => f.store.metadata(f.harness, "elsewhere", f.conversation.id, first.id, ctx), /not found/);
    await f.harness.commit((tx) => tx.appendEntry(f.conversation.id, { kind: "pi.reset", head: "self" }), ctx);
    assert.equal((await f.store.metadata(f.harness, "session", f.conversation.id, first.id, ctx)).id, first.id);
  } finally { await f.harness.close(ctx); await rm(f.root, { recursive: true, force: true }); }
});

test("uncommitted publication receipt recovers the original snapshot without duplicate entries", async () => {
  const f = await fixture();
  try {
    const commit = f.harness.commit;
    f.harness.commit = async () => { throw new Error("simulated commit failure"); };
    await assert.rejects(() => f.store.publish(f.harness, { ...f.input, bytes: Buffer.from("original") }, ctx), /simulated/);
    f.harness.commit = commit;
    const artifact = await f.store.publish(f.harness, { ...f.input, bytes: Buffer.from("replacement") }, ctx);
    assert.equal((await bytes(f.store, artifact)).toString(), "original");
    assert.equal((await f.harness.snapshot(Artifacts, f.conversation.id, ctx))?.items[artifact.id]?.id, artifact.id);
  } finally { await f.harness.close(ctx); await rm(f.root, { recursive: true, force: true }); }
});

test("rejects traversal, symlinks, hard links, private storage, credentials and byte limits; active markup is plain source", async () => {
  const f = await fixture();
  try {
    await writeFile(join(f.cwd, "plain"), "safe");
    await writeFile(join(f.cwd, ".env"), "private");
    await writeFile(join(f.cwd, "auth.json"), "private provider configuration");
    await writeFile(join(f.cwd, "backend.env"), "private core configuration");
    await symlink(join(f.cwd, "plain"), join(f.cwd, "linked"));
    await link(join(f.cwd, "plain"), join(f.cwd, "hard"));
    for (const path of ["../outside", "linked", "hard", ".env", "auth.json", "backend.env", join(f.session, "agent.sqlite")])
      await assert.rejects(() => f.store.publish(f.harness, { ...f.input, path, receiptKey: path }, ctx));
    await assert.rejects(() => f.store.publish(f.harness, { ...f.input, bytes: Buffer.from("-----BEGIN PRIVATE KEY-----") }, ctx), /credentials/);
    await assert.rejects(() => new ArtifactStore(f.session, { maxBytes: 3 }).publish(f.harness, { ...f.input, bytes: Buffer.from("1234") }, ctx), /limit/);
    const markup = await f.store.publish(f.harness, { ...f.input, bytes: Buffer.from("<svg onload='alert(1)'></svg>"), name: "page.svg", receiptKey: "markup" }, ctx);
    assert.equal(markup.mimeType, "text/plain; charset=utf-8");
    const png = Buffer.alloc(24); png.set([137, 80, 78, 71, 13, 10, 26, 10]); png.write("IHDR", 12); png.writeUInt32BE(50000, 16); png.writeUInt32BE(50000, 20);
    await assert.rejects(() => f.store.publish(f.harness, { ...f.input, bytes: png, receiptKey: "huge-image" }, ctx), /dimensions/);
  } finally { await f.harness.close(ctx); await rm(f.root, { recursive: true, force: true }); }
});

test("broad workspace access does not publish the default XDG Fleet registry", async () => {
  const f = await fixture();
  const previous = process.env.XDG_DATA_HOME;
  try {
    process.env.XDG_DATA_HOME = join(f.cwd, "state");
    const privateRoot = join(process.env.XDG_DATA_HOME, "meall-fleet");
    await mkdir(privateRoot, { recursive: true });
    await writeFile(join(privateRoot, "network.sqlite"), "private device registry");
    await assert.rejects(() => f.store.publish(f.harness, {
      ...f.input, path: "state/meall-fleet/network.sqlite", receiptKey: "private-registry",
    }, ctx), /Private storage/);
    assert.equal((await f.conversation.entries({}, 100, undefined, ctx)).items.some(entry => entry.kind === "fleet.artifact"), false);
  } finally {
    if (previous === undefined) delete process.env.XDG_DATA_HOME;
    else process.env.XDG_DATA_HOME = previous;
    await f.harness.close(ctx); await rm(f.root, { recursive: true, force: true });
  }
});

test("rejects a source mutated during the bounded copy without publishing an entry", async () => {
  const f = await fixture();
  const path = join(f.cwd, "changing");
  await writeFile(path, Buffer.alloc(256 * 1024, 65));
  const probe = await open(path, "r");
  const prototype: Pick<FileHandle, "read"> = Object.getPrototypeOf(probe);
  const originalRead = prototype.read;
  let mutated = false;
  prototype.read = async function (this: FileHandle, ...args: unknown[]) {
    const result = await Reflect.apply(originalRead, this, args);
    if (!mutated) { mutated = true; await writeFile(path, "changed during snapshot"); }
    return result;
  };
  try {
    await assert.rejects(() => f.store.publish(f.harness, { ...f.input, path: "changing" }, ctx), /changed while being copied/);
    assert.equal((await f.conversation.entries({}, 100, undefined, ctx)).items.some((entry) => entry.kind === "fleet.artifact"), false);
  } finally {
    prototype.read = originalRead;
    await probe.close(); await f.harness.close(ctx); await rm(f.root, { recursive: true, force: true });
  }
});

test("artifact HTTP streams bytes with HEAD, conditional single ranges, safe headers and contextual visibility", async () => {
  const f = await fixture();
  const app = express(), router = Router();
  const artifact = await f.store.publish(f.harness, { ...f.input, bytes: Buffer.from("0123456789"), name: 'résumé "one".html' }, ctx);
  mountArtifactRoutes(router, { resolve: () => ({ store: f.store, harness: f.harness, sessionId: "session", agentId: f.conversation.id, context: ctx }) });
  app.use("/v1", router); app.use(errorMiddleware);
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address() as AddressInfo; // A listening TCP server has an AddressInfo.
  const url = `http://127.0.0.1:${address.port}/v1/sessions/session/agents/main/artifacts/${artifact.id}/content`;
  try {
    const full = await fetch(url);
    assert.equal(full.status, 200); assert.equal(await full.text(), "0123456789");
    assert.equal(full.headers.get("x-content-type-options"), "nosniff");
    assert.equal(full.headers.get("content-security-policy"), "default-src 'none'; sandbox; frame-ancestors 'self'");
    assert.match(full.headers.get("content-disposition")!, /filename\*=UTF-8''r%C3%A9/);
    const etag = full.headers.get("etag")!;
    const partial = await fetch(url, { headers: { range: "bytes=2-5", "if-range": etag } });
    assert.equal(partial.status, 206); assert.equal(await partial.text(), "2345");
    assert.equal(partial.headers.get("content-range"), "bytes 2-5/10");
    const suffix = await fetch(url, { headers: { range: "bytes=-3" } });
    assert.equal(await suffix.text(), "789");
    const stale = await fetch(url, { headers: { range: "bytes=2-5", "if-range": '"old"' } });
    assert.equal(stale.status, 200); assert.equal(await stale.text(), "0123456789");
    const bad = await fetch(url, { headers: { range: "bytes=20-" } });
    assert.equal(bad.status, 416); assert.equal(bad.headers.get("content-range"), "bytes */10");
    const head = await fetch(url, { method: "HEAD", headers: { range: "bytes=1-2" } });
    assert.equal(head.status, 206); assert.equal(head.headers.get("content-length"), "2"); assert.equal(await head.text(), "");
    const download = await fetch(url + "?download=1");
    assert.match(download.headers.get("content-disposition")!, /^attachment;/); await download.body?.cancel();
    assert.equal((await fetch(url.replace(artifact.id, "0".repeat(32)))).status, 404);
    assert.deepEqual(artifactRange("bytes=0-99", 10), { start: 0, end: 9 });
    assert.equal(artifactRange("bytes=0-1,3-4", 10), undefined);
  } finally {
    const closed = Promise.withResolvers<void>();
    server.close((error) => error ? closed.reject(error) : closed.resolve());
    await closed.promise;
    await f.harness.close(ctx); await rm(f.root, { recursive: true, force: true });
  }
});

test("only inline byte-detected PDFs permit native renderer scripts without granting same-origin access", async () => {
  const f = await fixture();
  const app = express(), router = Router();
  mountArtifactRoutes(router, { resolve: () => ({ store: f.store, harness: f.harness, sessionId: "session", agentId: f.conversation.id, context: ctx }) });
  app.use("/v1", router); app.use(errorMiddleware);
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address() as AddressInfo;
  const base = `http://127.0.0.1:${address.port}/v1/sessions/session/agents/main/artifacts`;
  const passivePolicy = "default-src 'none'; sandbox; frame-ancestors 'self'";
  const pdfPolicy = "default-src 'none'; sandbox allow-scripts; frame-ancestors 'self'";
  try {
    // The response policy follows detected bytes, never a caller's PDF filename.
    const candidates = [
      { name: "document.pdf", bytes: Buffer.from("%PDF-1.7\n"), policy: pdfPolicy },
      { name: "html.pdf", bytes: Buffer.from("<!doctype html><script>parent.document.body.replaceChildren()</script>"), policy: passivePolicy },
      { name: "image.pdf", bytes: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>'), policy: passivePolicy },
      { name: "source.txt", bytes: Buffer.from("plain source"), policy: passivePolicy },
    ];
    for (const [index, candidate] of candidates.entries()) {
      const artifact = await f.store.publish(f.harness, { ...f.input, bytes: candidate.bytes, name: candidate.name, receiptKey: `policy:${index}` }, ctx);
      const url = `${base}/${artifact.id}/content`;
      for (const request of [{}, { method: "HEAD" }, { headers: { range: "bytes=0-4" } }]) {
        const response = await fetch(url, request);
        assert.equal(response.headers.get("content-security-policy"), candidate.policy);
        assert.equal(response.headers.get("x-content-type-options"), "nosniff");
        assert.equal(response.headers.get("cross-origin-resource-policy"), "same-origin");
        if (candidate.policy === pdfPolicy) assert.equal(response.headers.get("content-type"), "application/pdf");
        await response.body?.cancel();
      }
      const download = await fetch(`${url}?download=1`);
      assert.equal(download.headers.get("content-security-policy"), passivePolicy);
      assert.match(download.headers.get("content-disposition")!, /^attachment;/);
      await download.body?.cancel();
    }
  } finally {
    const closed = Promise.withResolvers<void>();
    server.close((error) => error ? closed.reject(error) : closed.resolve());
    await closed.promise;
    await f.harness.close(ctx); await rm(f.root, { recursive: true, force: true });
  }
});

test("agent text reads preserve immutable UTF-8 pages and enforce conversation visibility and bounds", async () => {
  const f = await fixture();
  try {
    const original = "abc😀résumé\n" + JSON.stringify({ files: 529, repository: "example/project" });
    await writeFile(join(f.cwd, "report.json"), original);
    const artifact = await f.store.publish(f.harness, { ...f.input, path: "report.json" }, ctx);
    await writeFile(join(f.cwd, "report.json"), "changed");
    let offset = 0, text = "";
    do {
      const page = await f.store.readText(f.harness, "session", f.conversation.id, artifact.id, ctx, offset, 4);
      text += page.text;
      if (page.nextOffset === null) break;
      assert.ok(page.nextOffset > offset, "each page makes progress, including four-byte characters");
      offset = page.nextOffset;
    } while (true);
    assert.equal(text, original);
    const end = await f.store.readText(f.harness, "session", f.conversation.id, artifact.id, ctx, artifact.size);
    assert.deepEqual({ text: end.text, next: end.nextOffset, truncated: end.truncated }, { text: "", next: null, truncated: false });
    const sibling = await f.harness.createConversation({ ownership: { kind: "ownerless" } }, ctx);
    await assert.rejects(() => f.store.readText(f.harness, "session", sibling.id, artifact.id, ctx), /not found/);
    await assert.rejects(() => f.store.readText(f.harness, "other", f.conversation.id, artifact.id, ctx), /not found/);
    await assert.rejects(() => f.store.readText(f.harness, "session", f.conversation.id, artifact.id, ctx, 4), /UTF-8/);
    await assert.rejects(() => f.store.readText(f.harness, "session", f.conversation.id, artifact.id, ctx, artifact.size + 1), /Offset/);
    await assert.rejects(() => f.store.readText(f.harness, "session", f.conversation.id, artifact.id, ctx, 0, 65537), /maxBytes/);
    const binary = await f.store.publish(f.harness, { ...f.input, receiptKey: "binary", bytes: Buffer.from([0, 255, 0]), name: "data.bin" }, ctx);
    await assert.rejects(() => f.store.readText(f.harness, "session", f.conversation.id, binary.id, ctx), /not UTF-8 text/);
  } finally { await f.harness.close(ctx); await rm(f.root, { recursive: true, force: true }); }
});
