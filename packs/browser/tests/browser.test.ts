import assert from "node:assert/strict";
import { test } from "node:test";
import { createServer } from "node:http";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { BrowserManager, click, download, inspect, navigate, pdf, screenshot, type as typeText } from "../backend/browser.js";

// This test intentionally requires real Chromium. Install it or set FLEET_CHROMIUM;
// no fake CDP server, generated image, or mocked download is used.
test("real managed Chromium navigates, inspects, interacts, captures PNG/PDF and streams authenticated downloads", { timeout: 120_000 }, async () => {
  const directory = await mkdtemp(join(tmpdir(), "fleet-browser-real-"));
  const payload = Buffer.from("Fleet browser download\n\0\xff", "binary");
  const server = createServer((request, response) => {
    if (request.url === "/download") {
      if (!request.headers.cookie?.includes("fixture=authorized")) { response.writeHead(403); response.end(); return; }
      response.writeHead(200, { "content-type": "application/octet-stream", "content-disposition": "attachment; filename=fixture.bin" });
      response.write(payload.subarray(0, 8)); response.end(payload.subarray(8)); return;
    }
    response.writeHead(200, { "content-type": "text/html", "set-cookie": "fixture=authorized; Path=/; SameSite=Strict" });
    response.end(`<!doctype html><title>Fleet real browser fixture</title><h1>Authorized fixture</h1><label>Name<input id="name"></label><button id="submit" onclick="document.querySelector('#result').textContent=document.querySelector('#name').value">Submit</button><p id="result"></p>`);
  });
  const listening = Promise.withResolvers<void>(); server.listen(0, "127.0.0.1", listening.resolve); await listening.promise;
  const address = server.address(); assert(address && typeof address !== "string");
  const origin = `http://127.0.0.1:${address.port}`;
  const manager = new BrowserManager(join(directory, "private-pack"), undefined, process.env.FLEET_CHROMIUM, process.getuid?.() === 0);
  try {
    await manager.run("fixture-agent", async (page) => {
      await navigate(page, origin);
      const first = JSON.parse(String(await inspect(page))); assert.equal(first.title, "Fleet real browser fixture");
      assert(first.elements.some((element: { id: string }) => element.id === "submit"));
      await typeText(page, "#name", "Fleet typed text"); await click(page, "#submit");
      assert.match(String(await inspect(page)), /Fleet typed text/);
      const image = await screenshot(page); assert.deepEqual(image.subarray(0, 8), Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])); assert(image.length > 200);
      const document = await pdf(page); assert.equal(document.subarray(0, 5).toString(), "%PDF-"); assert(document.length > 200);
      let stagedPath = "";
      const result = await download(page, `${origin}/download`, directory, async (path) => { stagedPath = path; assert.deepEqual(await readFile(path), payload); return "published-real-download"; });
      assert.equal(result, "published-real-download"); await assert.rejects(stat(stagedPath), { code: "ENOENT" });
      await assert.rejects(navigate(page, "file:///etc/passwd"), /HTTP/);
    });
    assert.equal(manager.status().mode, "managed");
    assert.equal(manager.status().connections, 1);
    // A second logical agent gets its own newly-created target/profile, not the first tab.
    await manager.run("other-agent", async (page) => assert.equal(JSON.parse(String(await inspect(page))).url, "about:blank"));
  } finally {
    await manager.close();
    const closed = Promise.withResolvers<void>(); server.close(() => closed.resolve()); server.closeAllConnections(); await closed.promise;
    await rm(directory, { recursive: true, force: true });
  }
});
