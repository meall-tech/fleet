import { test } from "node:test";
import assert from "node:assert/strict";
import { deflateSync } from "node:zlib";
import { artifactReference, artifactText, artifactUrl, passivePresentation, textPreviewLimit, wireImageUrl } from "../apps/fleet-web-fe/src/client/artifacts.js";
import { artifactMarkdown } from "../apps/fleet-web-fe/src/client/artifact-markdown.js";

const id = "a".repeat(32);
const context = { deviceId: "remote/device", sessionId: "session space", agentId: 7 };

test("artifact markdown resolves parsed links/images in the exact conversation, not code or paths", () => {
  const input = `[download](fleet-artifact:${id}) ![plot](fleet-artifact:${id}) \`fleet-artifact:${id}\``;
  const first = artifactMarkdown(input, context);
  assert.ok(first.includes(`href="${artifactUrl(context, id)}"`));
  assert.ok(first.includes(`src="${artifactUrl(context, id)}"`));
  assert.ok(first.includes(`<code>fleet-artifact:${id}</code>`));
  const other = artifactMarkdown(input, { ...context, agentId: 8 });
  assert.notEqual(first, other);
  assert.ok(other.includes("/agents/8/artifacts/"));
  assert.equal(artifactReference(`fleet-artifact:${id}`), undefined);
  for (const invalid of ["../secret", `${id}?token=x`, `${id}/content`, "file:///etc/passwd"]) {
    assert.equal(artifactReference(`fleet-artifact:${invalid}`, context), undefined);
    assert.throws(() => artifactUrl(context, invalid));
  }
  assert.equal(artifactReference("https://example.com/a", context), "https://example.com/a");
});

test("active and mismatched artifact types cannot become passive media", () => {
  for (const artifact of [
    { presentation: "image", mimeType: "image/svg+xml", name: "plot.svg" },
    { presentation: "pdf", mimeType: "text/html", name: "report.pdf" },
    { presentation: "image", mimeType: "image/png", name: "page.HTML" },
  ]) assert.equal(passivePresentation(artifact), "text");
  assert.equal(passivePresentation({ presentation: "image", mimeType: "text/plain", name: "x" }), "download");
  for (const [presentation, mimeType] of [["image", "image/png"], ["pdf", "application/pdf"], ["video", "video/mp4"], ["audio", "audio/mpeg"]]) {
    assert.equal(passivePresentation({ presentation, mimeType, name: "file" }), presentation);
  }
  assert.equal(wireImageUrl({ type: "image", mimeType: "image/png", data: "AA==" }), undefined);
  assert.equal(wireImageUrl({ type: "image", mimeType: "image/svg+xml", data: "AA==" }), undefined);
  assert.equal(wireImageUrl({ type: "image", mimeType: "image/png", data: "https://evil" }), undefined);
});

// Complete 1x1 rasters encoded by ImageMagick, not dimension-only header mocks.
const rasterFixtures = [
  ["image/jpeg", "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAMCAgICAgMCAgIDAwMDBAYEBAQEBAgGBgUGCQgKCgkICQkKDA8MCgsOCwkJDRENDg8QEBEQCgwSExIQEw8QEBD/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AVN//2Q=="],
  ["image/gif", "R0lGODlhAQABAPAAAP///wAAACH5BAAAAAAALAAAAAABAAEAAAICRAEAOw=="],
  ["image/webp", "UklGRiQAAABXRUJQVlA4IBgAAAAwAQCdASoBAAEAAgA0JaQAA3AA/vuUAAA="],
  ["image/webp", "UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA="],
  ["image/webp", "UklGRkAAAABXRUJQVlA4WAoAAAAQAAAAAAAAAAAAQUxQSAIAAAAAgFZQOCAYAAAAMAEAnQEqAQABAAIANCWkAANwAP77lAAA"],
  ["image/webp", "UklGRsAAAABXRUJQVlA4WAoAAAACAAAAAAAAAAAAQU5JTQYAAAD/////AABBTk1GSAAAAAAAAAAAAAAAAAAAAGQAAAJWUDggMAAAANABAJ0BKgEAAQACADQloAJ0ugH4AAOwAP7wxAv/ILlhdcjX/yA/5Af8gP/48gAAAEFOTUZEAAAAAAAAAAAAAAAAAAAAZAAAAFZQOCAsAAAAlAEAnQEqAQABAAAANCWgAnS6AAOYAP75k2//kB//kB//kB//ID/iF3sgMAA="],
] as const;

function pngChunk(kind: string, payload: Buffer): Buffer {
  const chunk = Buffer.alloc(payload.length + 12);
  chunk.writeUInt32BE(payload.length);
  chunk.write(kind, 4, 4, "ascii");
  payload.copy(chunk, 8);
  let crc = 0xffffffff;
  for (const byte of chunk.subarray(4, -4)) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  }
  chunk.writeUInt32BE((crc ^ 0xffffffff) >>> 0, chunk.length - 4);
  return chunk;
}

/** A complete, highly compressed 1-bit grayscale PNG, with valid chunk CRCs. */
function pngFixture(width: number, height: number): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 1;
  const pixels = Buffer.alloc(height * (1 + Math.ceil(width / 8)));
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", deflateSync(pixels)),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

test("wire raster URLs accept real PNG, JPEG, GIF and all WebP headers without a browser decoder", () => {
  const fixtures = [...rasterFixtures, ["image/png", pngFixture(1, 1).toString("base64")]];
  for (const [mimeType, data] of fixtures) {
    assert.equal(wireImageUrl({ type: "image", mimeType, data }), `data:${mimeType};base64,${data}`);
    for (const other of ["image/png", "image/jpeg", "image/gif", "image/webp"].filter((mime) => mime !== mimeType)) {
      assert.equal(wireImageUrl({ type: "image", mimeType: other, data }), undefined, `${mimeType} cannot masquerade as ${other}`);
    }
  }
});

test("wire PNGs enforce the inclusive 32-million-pixel bound before exposing compressed bombs", () => {
  for (const [width, height, accepted] of [[8000, 4000, true], [8001, 4000, false], [10000, 10000, false]] as const) {
    const bytes = pngFixture(width, height);
    assert.ok(bytes.length < 64 * 1024, "the compressed bomb is much smaller than the byte limit");
    const data = bytes.toString("base64");
    assert.equal(wireImageUrl({ type: "image", mimeType: "image/png", data }), accepted ? `data:image/png;base64,${data}` : undefined);
  }
  const bytes = pngFixture(1, 1);
  for (const [width, height] of [[0, 1], [1, 0], [0xffffffff, 0xffffffff], [0x80000000, 1]]) {
    const mutated = Buffer.from(bytes);
    mutated.writeUInt32BE(width, 16);
    mutated.writeUInt32BE(height, 20);
    assert.equal(wireImageUrl({ type: "image", mimeType: "image/png", data: mutated.toString("base64") }), undefined);
  }
});

test("wire raster headers reject truncation, invalid lengths, invalid base64 and unsupported formats", () => {
  const png = pngFixture(1, 1);
  for (let length = 0; length < 33; length++) {
    assert.equal(wireImageUrl({ type: "image", mimeType: "image/png", data: png.subarray(0, length).toString("base64") }), undefined);
  }
  for (const [offset, value] of [[8, 0xff], [12, 0], [24, 3], [25, 7], [26, 1], [27, 1], [28, 2]]) {
    const bytes = Buffer.from(png);
    bytes[offset] = value;
    assert.equal(wireImageUrl({ type: "image", mimeType: "image/png", data: bytes.toString("base64") }), undefined);
  }
  for (const data of ["", "A", "A==", "=AAA", "AAA=AAAA", "AA==\n", "https://evil", "A".repeat(24 * 1024 * 1024 + 4)]) {
    assert.equal(wireImageUrl({ type: "image", mimeType: "image/png", data }), undefined);
  }
  assert.equal(wireImageUrl({ type: "image", mimeType: "image/avif", data: png.toString("base64") }), undefined);
});

test("wire JPEG parsing bounds marker scans and rejects truncated, zero and oversized frames", () => {
  const jpeg = Buffer.from(rasterFixtures[0][1], "base64");
  const frame = jpeg.indexOf(Buffer.from([0xff, 0xc0]));
  assert.ok(frame > 0);
  for (const [width, height] of [[10000, 10000], [65535, 65535], [0, 1], [1, 0]]) {
    const bytes = Buffer.from(jpeg);
    bytes.writeUInt16BE(height, frame + 5);
    bytes.writeUInt16BE(width, frame + 7);
    assert.equal(wireImageUrl({ type: "image", mimeType: "image/jpeg", data: bytes.toString("base64") }), undefined);
  }
  for (let length = frame; length < frame + 13; length++) {
    assert.equal(wireImageUrl({ type: "image", mimeType: "image/jpeg", data: jpeg.subarray(0, length).toString("base64") }), undefined);
  }
  for (const length of [0, 1, 65535]) {
    const bytes = Buffer.from(jpeg);
    bytes.writeUInt16BE(length, frame + 2);
    assert.equal(wireImageUrl({ type: "image", mimeType: "image/jpeg", data: bytes.toString("base64") }), undefined);
  }
  const segment = Buffer.alloc(65537);
  segment.set([0xff, 0xe1, 0xff, 0xff]);
  const lateFrame = Buffer.concat([jpeg.subarray(0, 2), segment, jpeg.subarray(2)]);
  assert.equal(wireImageUrl({ type: "image", mimeType: "image/jpeg", data: lateFrame.toString("base64") }), undefined);
  const fill = Buffer.concat([jpeg.subarray(0, frame), Buffer.from([0xff, 0xff]), jpeg.subarray(frame)]);
  assert.ok(wireImageUrl({ type: "image", mimeType: "image/jpeg", data: fill.toString("base64") }));
});

test("wire GIFs validate frame dimensions as well as the logical screen", () => {
  const gif = Buffer.from(rasterFixtures[1][1], "base64");
  const descriptor = gif.indexOf(0x2c, 19);
  assert.ok(descriptor > 0);
  for (const offset of [6, descriptor + 5]) {
    const bytes = Buffer.from(gif);
    bytes.writeUInt16LE(10000, offset);
    bytes.writeUInt16LE(10000, offset + 2);
    assert.equal(wireImageUrl({ type: "image", mimeType: "image/gif", data: bytes.toString("base64") }), undefined);
  }
  for (const length of [6, 10, 12, 19, descriptor + 8, gif.length - 2]) {
    assert.equal(wireImageUrl({ type: "image", mimeType: "image/gif", data: gif.subarray(0, length).toString("base64") }), undefined);
  }
  const extensions = Buffer.concat([gif.subarray(0, 19), Buffer.from([0x21, 0xfe]), Buffer.alloc(200000, 1), gif.subarray(19)]);
  assert.equal(wireImageUrl({ type: "image", mimeType: "image/gif", data: extensions.toString("base64") }), undefined);
});

test("wire WebP rejects oversized dimensions, RIFF overflow and canvas/bitstream disagreements", () => {
  for (const [index, offset, encoding] of [[2, 26, "vp8"], [3, 21, "vp8l"], [4, 24, "vp8x"]] as const) {
    const bytes = Buffer.from(rasterFixtures[index][1], "base64");
    if (encoding === "vp8") {
      bytes.writeUInt16LE(10000, offset);
      bytes.writeUInt16LE(10000, offset + 2);
    } else if (encoding === "vp8l") {
      bytes.writeUInt32LE((9999 + 9999 * 16384) >>> 0, offset);
    } else {
      bytes.writeUIntLE(9999, offset, 3);
      bytes.writeUIntLE(9999, offset + 3, 3);
    }
    assert.equal(wireImageUrl({ type: "image", mimeType: "image/webp", data: bytes.toString("base64") }), undefined);
  }
  for (const index of [2, 3, 4, 5]) {
    const original = Buffer.from(rasterFixtures[index][1], "base64");
    for (const offset of [4, 16]) {
      const bytes = Buffer.from(original);
      bytes.writeUInt32LE(0xffffffff, offset);
      assert.equal(wireImageUrl({ type: "image", mimeType: "image/webp", data: bytes.toString("base64") }), undefined);
    }
    for (const length of [12, 19, 24, original.length - 1]) {
      assert.equal(wireImageUrl({ type: "image", mimeType: "image/webp", data: original.subarray(0, length).toString("base64") }), undefined);
    }
  }
  const extended = Buffer.from(rasterFixtures[4][1], "base64");
  extended.writeUIntLE(1, 24, 3); // Declares a 2x1 canvas around an actual 1x1 bitstream.
  assert.equal(wireImageUrl({ type: "image", mimeType: "image/webp", data: extended.toString("base64") }), undefined);
  const animation = Buffer.from(rasterFixtures[5][1], "base64");
  const frame = animation.indexOf(Buffer.from("ANMF"));
  animation.writeUIntLE(9999, frame + 14, 3);
  animation.writeUIntLE(9999, frame + 17, 3);
  assert.equal(wireImageUrl({ type: "image", mimeType: "image/webp", data: animation.toString("base64") }), undefined);
});

test("later animation frames and extended WebP payloads cannot bypass canvas bounds", () => {
  const gif = Buffer.from(rasterFixtures[1][1], "base64");
  const descriptor = gif.indexOf(0x2c, 19);
  const laterFrame = Buffer.from(gif.subarray(descriptor, -1));
  laterFrame.writeUInt16LE(10000, 5);
  laterFrame.writeUInt16LE(10000, 7);
  const animation = Buffer.concat([gif.subarray(0, -1), laterFrame, Buffer.from([0x3b])]);
  assert.equal(wireImageUrl({ type: "image", mimeType: "image/gif", data: animation.toString("base64") }), undefined);

  const webp = Buffer.from(rasterFixtures[4][1], "base64");
  const bitstream = webp.indexOf(Buffer.from("VP8 "));
  webp.writeUInt16LE(10000, bitstream + 14);
  webp.writeUInt16LE(10000, bitstream + 16);
  assert.equal(wireImageUrl({ type: "image", mimeType: "image/webp", data: webp.toString("base64") }), undefined);

  const metadata = Buffer.alloc(8);
  metadata.write("JUNK", "ascii");
  const tooManyChunks = Buffer.concat([Buffer.from(rasterFixtures[4][1], "base64"), ...Array<Buffer>(10000).fill(metadata)]);
  tooManyChunks.writeUInt32LE(tooManyChunks.length - 8, 4);
  assert.equal(wireImageUrl({ type: "image", mimeType: "image/webp", data: tooManyChunks.toString("base64") }), undefined);
});

test("source previews bound reads and cancel upstream even if Range is ignored", async () => {
  const original = globalThis.fetch;
  let cancelled = false;
  let headers: Headers | undefined;
  globalThis.fetch = async (_url, options) => {
    headers = new Headers(options?.headers);
    return new Response(new ReadableStream<Uint8Array>({
      start(controller) { controller.enqueue(new TextEncoder().encode("<script>" + "x".repeat(textPreviewLimit * 2))); },
      cancel() { cancelled = true; },
    }));
  };
  try {
    const result = await artifactText("/content", new AbortController().signal);
    assert.equal(result.text.length, textPreviewLimit);
    assert.ok(result.text.startsWith("<script>"), "source remains text for Vue to escape");
    assert.equal(result.truncated, true);
    assert.equal(cancelled, true);
    assert.equal(headers?.get("range"), `bytes=0-${textPreviewLimit}`);
  } finally { globalThis.fetch = original; }
});

test("source preview distinguishes exact bounds, partial responses, and empty files", async () => {
  const original = globalThis.fetch;
  try {
    globalThis.fetch = async () => new Response("x".repeat(textPreviewLimit), { headers: { "content-length": String(textPreviewLimit) } });
    assert.equal((await artifactText("/content", new AbortController().signal)).truncated, false);
    globalThis.fetch = async () => new Response("abc", { status: 206, headers: { "content-range": "bytes 0-2/9" } });
    assert.deepEqual(await artifactText("/content", new AbortController().signal), { text: "abc", truncated: true });
    globalThis.fetch = async () => new Response(null, { status: 416, headers: { "content-range": "bytes */0" } });
    assert.deepEqual(await artifactText("/content", new AbortController().signal), { text: "", truncated: false });
  } finally { globalThis.fetch = original; }
});
