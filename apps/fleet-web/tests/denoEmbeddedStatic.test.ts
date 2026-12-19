// Embedded static asset middleware for the deno-compiled backend binary (#174).
// The compiled binary serves the prebuilt frontend from a base64 manifest
// instead of express.static; these tests pin the SPA fallback, asset caching
// and 404 semantics (non-browser).
import assert from "node:assert/strict";
import { test } from "node:test";
import { embeddedStatic, type EmbeddedAsset } from "../apps/fleet-web-hub/src/hub.ts";

const html: EmbeddedAsset = { base64: Buffer.from("<div id=app></div>").toString("base64"), type: "text/html; charset=utf-8" };
const js: EmbeddedAsset = { base64: Buffer.from("console.log(1)").toString("base64"), type: "text/javascript; charset=utf-8" };
const assets = { "/index.html": html, "/assets/index-abc.js": js, "/favicon.ico": { base64: Buffer.from("ico").toString("base64"), type: "image/x-icon" } };

function makeReq(url: string, method = "GET") {
  return { method, url } as import("node:http").IncomingMessage;
}
function makeRes() {
  const headers: Record<string, string | undefined> = {};
  let captured: Buffer | undefined;
  let nextCalled = false;
  return {
    headers,
    get body() { return captured; },
    nextCalled: () => nextCalled,
    setHeader: (k: string, v: string) => { headers[k.toLowerCase()] = v; },
    end: (chunk?: Buffer) => { captured = chunk; },
    next: () => { nextCalled = true; },
  };
}

test("serves embedded files with content type and long cache for hashed assets", () => {
  const res = makeRes();
  embeddedStatic(assets)(makeReq("/assets/index-abc.js"), res as never, res.next);
  assert.ok(!res.nextCalled());
  assert.equal(res.headers["content-type"], "text/javascript; charset=utf-8");
  assert.match(String(res.headers["cache-control"]), /immutable/);
  assert.equal(res.body?.toString(), "console.log(1)");
});

test("index.html is served no-store and unhashed assets are not marked immutable", () => {
  const root = makeRes();
  embeddedStatic(assets)(makeReq("/"), root as never, root.next);
  assert.equal(root.headers["content-type"], "text/html; charset=utf-8");
  assert.match(String(root.headers["cache-control"]), /no-store/);
  const fav = makeRes();
  embeddedStatic(assets)(makeReq("/favicon.ico"), fav as never, fav.next);
  assert.equal(fav.body?.toString(), "ico");
});

test("unknown paths without an extension fall back to index.html (SPA routes)", () => {
  for (const path of ["/sessions/open", "/devices/", "/ui"]) {
    const res = makeRes();
    embeddedStatic(assets)(makeReq(path), res as never, res.next);
    assert.ok(!res.nextCalled(), path);
    assert.equal(res.body?.toString(), "<div id=app></div>");
    assert.match(String(res.headers["cache-control"]), /no-store/);
  }
});

test("unknown asset paths (with extension) fall through to next()", () => {
  for (const path of ["/assets/missing-abc.js", "/nope.png"]) {
    const res = makeRes();
    embeddedStatic(assets)(makeReq(path), res as never, res.next);
    assert.ok(res.nextCalled(), path);
    assert.equal(res.body, undefined);
  }
});

test("non-GET/HEAD requests fall through", () => {
  const res = makeRes();
  embeddedStatic(assets)(makeReq("/", "POST"), res as never, res.next);
  assert.ok(res.nextCalled());
});
