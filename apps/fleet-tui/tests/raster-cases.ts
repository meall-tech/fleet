import assert from "node:assert/strict";
import sharp from "sharp";
import { GifReader, GifWriter } from "omggif";
import { deflateSync } from "node:zlib";

export interface RasterCase {
  name: string;
  mimeType: string;
  bytes?: Buffer;
  allocate?: number;
  width?: number;
  height?: number;
  color?: number[];
  pixels?: Buffer;
  error?: RegExp;
}
export interface RasterResult { data?: string; width?: number; height?: number; rendered?: boolean; error?: string }

function pngChunk(kind: string, data: Buffer): Buffer {
  const chunk = Buffer.alloc(data.length + 12);
  chunk.writeUInt32BE(data.length); chunk.write(kind, 4); data.copy(chunk, 8);
  let crc = 0xffffffff;
  for (let index = 4; index < chunk.length - 4; index++) {
    crc ^= chunk[index];
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  chunk.writeUInt32BE((crc ^ 0xffffffff) >>> 0, chunk.length - 4);
  return chunk;
}
function avifBox(kind: string, data: Buffer): Buffer {
  const box = Buffer.alloc(data.length + 8);
  box.writeUInt32BE(box.length); box.write(kind, 4); data.copy(box, 8);
  return box;
}

export async function rasterCases(): Promise<RasterCase[]> {
  const cases: RasterCase[] = [];
  for (const format of ["png", "jpeg", "gif", "webp", "avif"] as const) {
    const bytes = await sharp({ create: { width: 8, height: 5, channels: 3, background: "#aabbcc" } }).toFormat(format).toBuffer();
    cases.push({ name: format, mimeType: `image/${format}`, bytes, width: 8, height: 5, color: [170, 187, 204, 255] });
  }
  const compatibleAvif = Buffer.from(cases.find((entry) => entry.name === "avif")!.bytes!);
  compatibleAvif.write("mif1", 8); compatibleAvif.write("avif", 16);
  cases.push({ name: "AVIF compatible brand", mimeType: "image/avif", bytes: compatibleAvif, width: 8, height: 5, color: [170, 187, 204, 255] });
  const large = await sharp({ create: { width: 2000, height: 1500, channels: 4, background: "#aabbcc80" } }).png().toBuffer();
  cases.push({ name: "bounded resize with alpha", mimeType: "image/png", bytes: large, width: 1600, height: 1200, color: [170, 187, 204, 128] });
  const narrow = await sharp({ create: { width: 1, height: 2000, channels: 3, background: "#aabbcc" } }).png().toBuffer();
  cases.push({ name: "narrow resize stays nonzero", mimeType: "image/png", bytes: narrow, width: 1, height: 1200, color: [170, 187, 204, 255] });
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(4); ihdr.writeUInt32BE(3, 4); ihdr[8] = 8; ihdr[9] = 6;
  const control = Buffer.alloc(8); control.writeUInt32BE(2);
  const firstFrame = Buffer.alloc(26);
  firstFrame.writeUInt32BE(4, 4); firstFrame.writeUInt32BE(3, 8); firstFrame.writeUInt16BE(1, 20); firstFrame.writeUInt16BE(10, 22);
  const secondFrame = Buffer.from(firstFrame); secondFrame.writeUInt32BE(1);
  const scanlines = [Buffer.alloc(51), Buffer.alloc(51)];
  for (let frame = 0; frame < 2; frame++) for (let y = 0; y < 3; y++) for (let x = 0; x < 4; x++) {
    scanlines[frame][y * 17 + 1 + x * 4 + frame * 2] = 255;
    scanlines[frame][y * 17 + 1 + x * 4 + 3] = 255;
  }
  const sequence = Buffer.alloc(4); sequence.writeUInt32BE(2);
  const apng = Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), pngChunk("IHDR", ihdr),
    pngChunk("acTL", control), pngChunk("fcTL", firstFrame), pngChunk("IDAT", deflateSync(scanlines[0])),
    pngChunk("fcTL", secondFrame), pngChunk("fdAT", Buffer.concat([sequence, deflateSync(scanlines[1])])), pngChunk("IEND", Buffer.alloc(0)),
  ]);
  cases.push({ name: "APNG first frame", mimeType: "image/png", bytes: apng, width: 4, height: 3, color: [255, 0, 0, 255] });
  const buffer = Buffer.alloc(4096);
  const gif = new GifWriter(buffer, 4, 3, { palette: [0xff0000, 0x0000ff], loop: 0 });
  gif.addFrame(0, 0, 4, 3, new Array(12).fill(0), { delay: 10 });
  gif.addFrame(0, 0, 4, 3, new Array(12).fill(1), { delay: 10 });
  const animation = buffer.subarray(0, gif.end());
  cases.push({ name: "GIF first frame", mimeType: "image/gif", bytes: animation, width: 4, height: 3, color: [255, 0, 0, 255] });
  const webp = await sharp(animation, { animated: true }).webp({ lossless: true }).toBuffer();
  cases.push({ name: "WebP first frame", mimeType: "image/webp", bytes: webp, width: 4, height: 3, color: [255, 0, 0, 255] });
  const partialBuffer = Buffer.alloc(4096);
  const partialWriter = new GifWriter(partialBuffer, 4, 3, { palette: [0xff0000, 0x0000ff], loop: 0 });
  partialWriter.addFrame(1, 1, 2, 1, [0, 1], { transparent: 0, delay: 10 });
  partialWriter.addFrame(0, 0, 2, 1, [1, 0], { transparent: 0, delay: 10 });
  const partialGif = partialBuffer.subarray(0, partialWriter.end());
  cases.push({ name: "GIF partial transparent first frame", mimeType: "image/gif", bytes: partialGif, width: 4, height: 3, pixels: await sharp(partialGif).ensureAlpha().raw().toBuffer() });
  const partialWebp = await sharp(partialGif, { animated: true }).webp({ lossless: true }).toBuffer();
  cases.push({ name: "WebP transparent first frame", mimeType: "image/webp", bytes: partialWebp, width: 4, height: 3, pixels: await sharp(partialWebp).ensureAlpha().raw().toBuffer() });
  /*
   * The following libavif fixture is redistributed under BSD-2-Clause:
   * Copyright 2019 Joe Drago. All rights reserved.
   *
   * Redistribution and use in source and binary forms, with or without
   * modification, are permitted provided that the following conditions are met:
   * 1. Redistributions of source code must retain the above copyright notice,
   *    this list of conditions and the following disclaimer.
   * 2. Redistributions in binary form must reproduce the above copyright notice,
   *    this list of conditions and the following disclaimer in the documentation
   *    and/or other materials provided with the distribution.
   *
   * THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS"
   * AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE
   * IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE
   * ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE
   * LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR
   * CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF
   * SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS
   * INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN
   * CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE)
   * ARISING IN ANY WAY OUT OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF THE
   * POSSIBILITY OF SUCH DAMAGE.
   */
  // libavif's generated colors animation (BSD-2-Clause), source blob:
  // https://github.com/AOMediaCodec/libavif/blob/main/tests/data/colors-animated-8bpc.avif
  // afa875d1030cb48429efab1e0bb97044a6d5259a
  const animatedAvif = Buffer.from("AAAALGZ0eXBhdmlzAAAAAGF2aWZhdmlzbXNmMWlzbzhtaWYxbWlhZk1BMUIAAADybWV0YQAAAAAAAAAoaGRscgAAAAAAAAAAcGljdAAAAAAAAAAAAAAAAGxpYmF2aWYAAAAADnBpdG0AAAAAAAEAAAAeaWxvYwAAAABEAAABAAEAAAABAAAD/wAAACcAAAAoaWluZgAAAAAAAQAAABppbmZlAgAAAAABAABhdjAxQ29sb3IAAAAAamlwcnAAAABLaXBjbwAAABRpc3BlAAAAAAAAAJYAAACWAAAAEHBpeGkAAAAAAwgICAAAAAxhdjFDgQAMAAAAABNjb2xybmNseAABAA0ABoAAAAAXaXBtYQAAAAAAAAABAAEEAQKDBAAAAtltb292AAAAeG12aGQBAAAAAAAAAOEeaPkAAAAA4R5o+QAAAB4AAAAAAAAABQABAAABAAAAAAAAAAAAAAAAAQAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABAAACWXRyYWsAAABodGtoZAEAAAEAAAAA4R5o+QAAAADhHmj5AAAAAQAAAAAAAAAAAAAABQAAAAAAAAAAAAAAAAAAAAAAAQAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAEAAAAAAlgAAAJYAAAAAACxlZHRzAAAAJGVsc3QBAAAAAAAAAQAAAAAAAAAFAAAAAAAAAAAAAQAAAAABvW1kaWEAAAAsbWRoZAEAAAAAAAAA4R5o+QAAAADhHmj5AAAAHgAAAAAAAAAFVcQAAAAAAChoZGxyAAAAAAAAAABwaWN0AAAAAAAAAAAAAAAAbGliYXZpZgAAAAFhbWluZgAAABR2bWhkAAAAAQAAAAAAAAAAAAAAJGRpbmYAAAAcZHJlZgAAAAAAAAABAAAADHVybCAAAAABAAABIXN0YmwAAACVc3RzZAAAAAAAAAABAAAAhWF2MDEAAAAAAAAAAQAAAAAAAAAAAAAAAAAAAAAAlgCWAEgAAABIAAAAAAAAAAEKQU9NIENvZGluZwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAY//8AAAAMYXYxQ4EADAAAAAATY29scm5jbHgAAQANAAaAAAAAEGNjc3QAAAAAfAAAAAAAABhzdHRzAAAAAAAAAAEAAAAFAAAAAQAAABxzdHNjAAAAAAAAAAEAAAABAAAABQAAAAEAAAAoc3RzegAAAAAAAAAAAAAABQAAACcAAABxAAAABQAAAB4AAAAZAAAAFHN0Y28AAAAAAAAAAQAAA/8AAAAUc3RzcwAAAAAAAAABAAAAAQAAANxtZGF0EgAKDgAAAAO8rKm18iAhoNCAMhMQAIOAAACAAAAA68WmLgwN0VFAEgAyIygE4EAAACNDMAAAQAAEAAAI5GaQkUd/bswFI5vBHMZ0y37gMiMoAuCAAACjRMAAAEgABAAAJmbJSe35/O0RIFSFz19JmBBbIDIjMAPCAACBRoyAAACQAAgAHzrN8rMpo3C2RLHZWpMfPFZgFMQSABoBqBIAMhowBkQJgAFGjIAAAJAACAAzocBgRoYgfc/0/BIAMhUwCAARMAFGjIAAAJAACACzLt4uzyA=", "base64");
  // sharp/libheif does not recognize the animation's "avis" major brand.
  // This fixture also contains a primary still image holding its first frame;
  // select that existing AVIF representation only for the independent oracle.
  const primaryAvif = Buffer.from(animatedAvif);
  primaryAvif.write("avif", 8);
  const avifFirst = await sharp(primaryAvif).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  cases.push({ name: "AVIF first frame", mimeType: "image/avif", bytes: animatedAvif, width: avifFirst.info.width, height: avifFirst.info.height, color: Array.from(avifFirst.data.subarray(0, 4)) });
  // Exercise LZW dictionary growth using independent sharp decoding as oracle.
  const variedBuffer = Buffer.alloc(32_768);
  const palette = Array.from({ length: 256 }, (_, n) => n << 16 | ((n * 17) & 255) << 8 | ((n * 31) & 255));
  const varied = new GifWriter(variedBuffer, 87, 43, { palette });
  varied.addFrame(0, 0, 87, 43, Array.from({ length: 87 * 43 }, (_, n) => (n * 73 + (n >> 4)) & 255));
  const variedBytes = variedBuffer.subarray(0, varied.end());
  cases.push({ name: "GIF dictionary growth", mimeType: "image/gif", bytes: variedBytes, width: 87, height: 43, pixels: await sharp(variedBytes).ensureAlpha().raw().toBuffer() });
  const interlaced = Buffer.from(variedBytes);
  interlaced[new GifReader(variedBytes).frameInfo(0).data_offset - 1] |= 0x40;
  cases.push({ name: "interlaced GIF", mimeType: "image/gif", bytes: interlaced, width: 87, height: 43, pixels: await sharp(interlaced).ensureAlpha().raw().toBuffer() });

  const png = cases[0].bytes!;
  const huge = Buffer.from(png);
  huge.writeUInt32BE(5000, 16); huge.writeUInt32BE(5000, 20);
  cases.push({ name: "decoded pixel bound", mimeType: "image/png", bytes: huge, error: /pixel limit/ });
  cases.push({ name: "download byte bound", mimeType: "image/png", allocate: 12 * 1024 * 1024 + 1, error: /byte limit/ });
  const extent = Buffer.alloc(12); extent.writeUInt32BE(5000, 4); extent.writeUInt32BE(5000, 8);
  const crop = Buffer.alloc(32);
  for (const offset of [0, 4, 8, 12, 20, 28]) crop.writeUInt32BE(1, offset);
  const avifBrand = Buffer.alloc(12); avifBrand.write("avif"); avifBrand.write("avif", 8);
  const croppedAvif = Buffer.concat([
    avifBox("ftyp", avifBrand),
    avifBox("meta", Buffer.concat([Buffer.alloc(4), avifBox("iprp", avifBox("ipco", Buffer.concat([avifBox("ispe", extent), avifBox("clap", crop)])))])),
  ]);
  cases.push({ name: "AVIF crop cannot hide decoded pixel bound", mimeType: "image/avif", bytes: croppedAvif, error: /pixel limit/ });
  const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>');
  cases.push({ name: "active SVG", mimeType: "image/svg+xml", bytes: svg, error: /Unsupported/ });
  cases.push({ name: "SVG disguised as PNG", mimeType: "image/png", bytes: svg, error: /declared raster/ });
  cases.push({ name: "JPEG disguised as PNG", mimeType: "image/png", bytes: cases[1].bytes, error: /declared raster/ });
  cases.push({ name: "prototype MIME", mimeType: "toString", bytes: png, error: /Unsupported/ });
  cases.push({ name: "truncated PNG", mimeType: "image/png", bytes: png.subarray(0, 33), error: /./ });
  const invalidGif = Buffer.from(animation);
  invalidGif[new GifReader(animation).frameInfo(0).data_offset] = 255;
  cases.push({ name: "invalid GIF LZW", mimeType: "image/gif", bytes: invalidGif, error: /GIF code size/ });
  const frameBounds = Buffer.from(animation);
  const descriptor = new GifReader(animation).frameInfo(0).data_offset - 9;
  frameBounds.writeUInt16LE(65535, descriptor + 4);
  cases.push({ name: "GIF frame exceeds canvas", mimeType: "image/gif", bytes: frameBounds, error: /bounds|pixel limit/ });
  const smallWebp = cases.find((entry) => entry.name === "webp")!.bytes!;
  const extended = Buffer.alloc(30);
  extended.write("RIFF"); extended.writeUInt32LE(smallWebp.length - 8 + 18, 4); extended.write("WEBP", 8);
  extended.write("VP8X", 12); extended.writeUInt32LE(10, 16);
  cases.push({ name: "WebP canvas cannot hide larger bitstream", mimeType: "image/webp", bytes: Buffer.concat([extended, smallWebp.subarray(12)]), error: /decoded frame size/ });
  cases.push({ ...cases[0], name: "PNG decoder remains usable after rejection" });
  return cases;
}

export async function assertRasterResult(input: RasterCase, result: RasterResult): Promise<void> {
  if (input.error) {
    assert.match(result.error ?? "", input.error, input.name);
    assert.equal(result.data, undefined, input.name);
    return;
  }
  assert.equal(result.error, undefined, input.name);
  assert.equal(result.width, input.width, input.name);
  assert.equal(result.height, input.height, input.name);
  const bytes = Buffer.from(result.data!, "base64");
  const metadata = await sharp(bytes).metadata();
  assert.equal(metadata.format, "png", input.name);
  assert.ok((metadata.pages ?? 1) === 1, `${input.name}: output must not animate`);
  const { data, info } = await sharp(bytes).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  assert.equal(info.width, input.width, input.name);
  assert.equal(info.height, input.height, input.name);
  if (input.pixels) {
    assert.equal(data.length, input.pixels.length, input.name);
    for (let offset = 0; offset < data.length; offset += 4) {
      assert.equal(data[offset + 3], input.pixels[offset + 3], `${input.name}: alpha at ${offset / 4}`);
      if (data[offset + 3]) for (let channel = 0; channel < 3; channel++)
        assert.equal(data[offset + channel], input.pixels[offset + channel], `${input.name}: channel ${channel} at ${offset / 4}`);
    }
  }
  if (input.color) for (const pixel of [0, Math.floor(info.width * info.height / 2), info.width * info.height - 1]) {
    for (let channel = 0; channel < 4; channel++) assert.ok(Math.abs(data[pixel * 4 + channel] - input.color[channel]) <= 8, `${input.name}: decoded channel ${channel} at ${pixel}`);
  }
}
