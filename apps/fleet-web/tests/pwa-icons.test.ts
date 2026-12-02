// #89: build-time PWA icon generation (maskable + any) from the green mark.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const { generateIcons, rasterizer } = await import(
  "../apps/fleet-web-fe/scripts/generate-pwa-icons"
);

function pngSize(bytes: Buffer): { width: number; height: number } {
  // PNG signature (8) + IHDR length (4) + type (4) → width at offset 16, height 20.
  assert.deepEqual([...bytes.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

test("icon generator produces correctly sized 192/512 any + maskable PNGs", (t) => {
  if (!rasterizer()) {
    t.skip("no SVG rasterizer (rsvg-convert / magick) on this machine");
    return;
  }
  const dist = mkdtempSync(join(tmpdir(), "fleet-pwa-icons-"));
  t.after(() => rmSync(dist, { recursive: true, force: true }));
  const { output, tool } = generateIcons(dist);
  assert.ok(output.length === 4, `four icons, got ${output.length}`);
  assert.ok(["rsvg-convert", "magick"].includes(tool));
  for (const file of output) {
    const bytes = readFileSync(join(dist, file));
    const size = pngSize(bytes);
    const expected = Number(file.match(/(\d+)/)?.[1]);
    assert.equal(size.width, expected, file);
    assert.equal(size.height, expected, file);
  }
});

test("maskable icon keeps the mark inside the safe zone on the dark chrome background", async () => {
  const { readFileSync: read } = await import("node:fs");
  const svg = read(resolve(here, "../apps/fleet-web-fe/public/icons/fleet-network-green.svg"), "utf8");
  assert.match(svg, /viewBox="0 0 64 64"/);
  // The generator script embeds the mark scaled to 0.6 inside the 64-unit canvas.
  const generator = read(
    resolve(here, "../apps/fleet-web-fe/scripts/generate-pwa-icons.ts"),
    "utf8",
  );
  assert.match(generator, /scale\(0\.6\)/);
  assert.match(generator, /fill="#101613"/);
});
