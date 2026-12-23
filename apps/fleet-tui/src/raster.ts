import { imageSize } from "image-size";
import { GifReader, type Frame } from "omggif";
import { decodeImage, encodeImage } from "./image-codecs.ts";

export const IMAGE_BYTES = 12 * 1024 * 1024;
const PIXELS = 24_000_000;
const FORMATS: Record<string, "png" | "jpeg" | "gif" | "webp" | "avif"> = {
  "image/png": "png", "image/jpeg": "jpeg", "image/gif": "gif", "image/webp": "webp", "image/avif": "avif",
};
type Raster = Pick<ImageData, "data" | "width" | "height">;

function checkSize(width: number, height: number): void {
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1 || width * height > PIXELS)
    throw new Error("Image exceeds decoded pixel limit; use /artifact save");
}

// Bound raw extents before libavif allocates pixels: cropped still-image
// properties and animated AV1 sample entries both describe decoded storage.
function avifMetadata(bytes: Buffer): { type: string; width: number; height: number } {
  let dimensions: { width: number; height: number } | undefined;
  let branded = false;
  const containers: Record<string, number> = {
    ":meta": 4, "meta:iprp": 0, "iprp:ipco": 0,
    ":moov": 0, "moov:trak": 0, "trak:mdia": 0, "mdia:minf": 0, "minf:stbl": 0, "stbl:stsd": 8,
  };
  function visit(start: number, end: number, container: string): void {
    let offset = start;
    while (offset < end) {
      if (offset + 8 > end) throw new Error("Invalid AVIF box");
      const kind = bytes.toString("ascii", offset + 4, offset + 8);
      let size = bytes.readUInt32BE(offset);
      let header = 8;
      if (size === 1) {
        if (offset + 16 > end) throw new Error("Invalid AVIF box");
        const extended = bytes.readBigUInt64BE(offset + 8);
        if (extended > BigInt(end - offset)) throw new Error("Invalid AVIF box");
        size = Number(extended);
        header = 16;
      } else if (size === 0) size = end - offset;
      if (size < header || offset + size > end) throw new Error("Invalid AVIF box");
      if (kind === "ftyp" && container === "") {
        if (size < header + 8 || (size - header) % 4) throw new Error("Invalid AVIF brand box");
        for (let p = offset + header; p < offset + size; p += 4) {
          if (p === offset + header + 4) continue; // minor version, not a brand
          const brand = bytes.toString("ascii", p, p + 4);
          branded ||= brand === "avif" || brand === "avis";
        }
      }
      let width: number | undefined, height: number | undefined;
      if (kind === "ispe" && container === "ipco") {
        if (size < header + 12) throw new Error("Invalid AVIF dimensions");
        width = bytes.readUInt32BE(offset + header + 4); height = bytes.readUInt32BE(offset + header + 8);
      } else if (kind === "av01" && container === "stsd") {
        if (size < header + 28) throw new Error("Invalid AVIF sample dimensions");
        width = bytes.readUInt16BE(offset + header + 24); height = bytes.readUInt16BE(offset + header + 26);
      }
      if (width !== undefined && height !== undefined) {
        checkSize(width, height);
        dimensions ??= { width, height };
      }
      const skip = containers[`${container}:${kind}`];
      if (skip !== undefined) {
        if (size < header + skip) throw new Error("Invalid AVIF container");
        visit(offset + header + skip, offset + size, kind);
      }
      offset += size;
    }
  }
  visit(0, bytes.length, "");
  if (!branded || !dimensions) throw new Error("Image bytes do not match the declared raster type");
  return { type: "avif", ...dimensions };
}

// omggif parses frame tables without allocating decoded frames. Its permissive
// LZW decoder only logs corrupt streams, so decode the first frame strictly:
// dictionary references, subblocks, palette indices and output length are bound.
function gifIndices(bytes: Buffer, frame: Frame): Uint8Array {
  let offset = frame.data_offset;
  const minimum = bytes[offset++];
  if (minimum < 2 || minimum > 8) throw new Error("Invalid GIF code size");
  const clear = 1 << minimum;
  const end = clear + 1;
  const prefix = new Uint16Array(4096);
  const suffix = new Uint8Array(4096);
  const stack = new Uint8Array(4097);
  const output = new Uint8Array(frame.width * frame.height);
  let available = end + 1, bits = minimum + 1, previous = -1, first = 0;
  let accumulator = 0, bitCount = 0, remaining = 0, written = 0;
  while (true) {
    while (bitCount < bits) {
      if (!remaining) {
        if (offset >= frame.data_offset + frame.data_length) throw new Error("Truncated GIF stream");
        remaining = bytes[offset++];
        if (!remaining || offset + remaining > bytes.length) throw new Error("Truncated GIF stream");
      }
      accumulator |= bytes[offset++] << bitCount;
      bitCount += 8;
      remaining--;
    }
    let code = accumulator & ((1 << bits) - 1);
    accumulator >>>= bits;
    bitCount -= bits;
    if (code === clear) { available = end + 1; bits = minimum + 1; previous = -1; continue; }
    if (code === end) {
      if (written !== output.length) throw new Error("Invalid GIF pixel count");
      return output;
    }
    const original = code;
    let top = 0;
    if (code === available && previous >= 0) { stack[top++] = first; code = previous; }
    else if (code >= available) throw new Error("Invalid GIF dictionary reference");
    while (code >= clear) {
      if (code <= end || code >= available || top >= 4096) throw new Error("Invalid GIF dictionary reference");
      stack[top++] = suffix[code];
      code = prefix[code];
    }
    first = code;
    stack[top++] = first;
    if (written + top > output.length) throw new Error("Invalid GIF pixel count");
    while (top) output[written++] = stack[--top];
    if (previous >= 0 && available < 4096) {
      prefix[available] = previous;
      suffix[available++] = first;
      if (available === 1 << bits && bits < 12) bits++;
    }
    previous = original;
  }
}
function decodeGif(bytes: Buffer): Raster {
  const reader = new GifReader(bytes);
  const { width, height } = reader;
  checkSize(width, height);
  const frame = reader.frameInfo(0);
  checkSize(frame.width, frame.height);
  if (frame.x + frame.width > width || frame.y + frame.height > height || frame.palette_offset === null || frame.palette_size === null || frame.palette_offset + frame.palette_size * 3 > bytes.length)
    throw new Error("Invalid GIF frame bounds or palette");
  const indices = gifIndices(bytes, frame);
  const data = new Uint8ClampedArray(width * height * 4);
  // GIF's transparent index also makes the initial canvas transparent. Otherwise
  // use the logical screen's global background for partial first frames.
  if (frame.transparent_index === null && (bytes[10] & 0x80)) {
    const background = bytes[11];
    const colors = 1 << ((bytes[10] & 7) + 1);
    if (background >= colors || 13 + colors * 3 > bytes.length) throw new Error("Invalid GIF background");
    const color = 13 + background * 3;
    for (let p = 0; p < data.length; p += 4) {
      data[p] = bytes[color]; data[p + 1] = bytes[color + 1]; data[p + 2] = bytes[color + 2]; data[p + 3] = 255;
    }
  }
  let source = 0;
  const passes = frame.interlaced ? [[0, 8], [4, 8], [2, 4], [1, 2]] : [[0, 1]];
  for (const [start, step] of passes) for (let y = start; y < frame.height; y += step) for (let x = 0; x < frame.width; x++) {
    const index = indices[source++];
    if (index >= frame.palette_size) throw new Error("Invalid GIF palette index");
    if (index === frame.transparent_index) continue;
    const p = ((y + frame.y) * width + x + frame.x) * 4;
    const color = frame.palette_offset + index * 3;
    data[p] = bytes[color]; data[p + 1] = bytes[color + 1]; data[p + 2] = bytes[color + 2]; data[p + 3] = 255;
  }
  return { data, width, height };
}

async function decodeWebp(bytes: Buffer, width: number, height: number, allowAnimation = true): Promise<Raster> {
  if (bytes.readUInt32LE(4) !== bytes.length - 8) throw new Error("Invalid WebP container size");
  let animated = false;
  for (let offset = 12; offset < bytes.length;) {
    if (offset + 8 > bytes.length) throw new Error("Invalid WebP chunk");
    const kind = bytes.toString("ascii", offset, offset + 4);
    const size = bytes.readUInt32LE(offset + 4);
    const end = offset + 8 + size;
    if (end + (size & 1) > bytes.length) throw new Error("Invalid WebP chunk");
    if (kind === "ANIM") {
      if (!allowAnimation || size !== 6) throw new Error("Invalid WebP animation header");
      animated = true;
    }
    if (kind === "ANMF") {
      if (!animated || size < 16) throw new Error("Invalid WebP animation frame");
      const x = bytes.readUIntLE(offset + 8, 3) * 2, y = bytes.readUIntLE(offset + 11, 3) * 2;
      const frameWidth = bytes.readUIntLE(offset + 14, 3) + 1, frameHeight = bytes.readUIntLE(offset + 17, 3) + 1;
      checkSize(frameWidth, frameHeight);
      if (x + frameWidth > width || y + frameHeight > height) throw new Error("Invalid WebP frame bounds");
      // libwebp's still-image decoder rejects animation. Wrap only the first
      // ANMF's ALPH/VP8/VP8L payload in a still RIFF container, then composite it.
      const payload = bytes.subarray(offset + 24, end);
      const header = Buffer.alloc(30);
      header.write("RIFF"); header.writeUInt32LE(payload.length + 22, 4); header.write("WEBP", 8);
      header.write("VP8X", 12); header.writeUInt32LE(10, 16); header[20] = bytes[20] & 0x10;
      header.writeUIntLE(frameWidth - 1, 24, 3); header.writeUIntLE(frameHeight - 1, 27, 3);
      const frame = await decodeWebp(Buffer.concat([header, payload]), frameWidth, frameHeight, false);
      if (frame.width !== frameWidth || frame.height !== frameHeight) throw new Error("Invalid WebP decoded frame size");
      if (x === 0 && y === 0 && frameWidth === width && frameHeight === height) return frame;
      // Match WebPAnimDecoder: the initial compositing canvas is transparent.
      // ANIM's background is a presentation hint, not an opaque first-frame fill.
      // Against an empty canvas, both blend modes yield the frame's RGBA pixels.
      const data = new Uint8ClampedArray(width * height * 4);
      for (let row = 0; row < frameHeight; row++) {
        const source = row * frameWidth * 4, target = ((row + y) * width + x) * 4;
        data.set(frame.data.subarray(source, source + frameWidth * 4), target);
      }
      return { data, width, height };
    }
    if (kind === "VP8 " || kind === "VP8L") {
      // VP8X's canvas can lie about the bitstream dimensions. Inspect the
      // actual encoded frame before libwebp can allocate its RGBA buffer.
      const probe = Buffer.alloc(20 + Math.min(size, 10));
      probe.write("RIFF"); probe.writeUInt32LE(probe.length - 8, 4); probe.write("WEBP", 8);
      bytes.copy(probe, 12, offset, offset + probe.length - 12);
      const actual = imageSize(probe);
      checkSize(actual.width, actual.height);
      if (actual.width !== width || actual.height !== height) throw new Error("Invalid WebP decoded frame size");
    }
    offset = end + (size & 1);
  }
  return decodeImage("webp", bytes);
}

function resize(image: Raster): Raster {
  const scale = Math.min(1, 1600 / image.width, 1200 / image.height);
  if (scale === 1) return image;
  const width = Math.max(1, Math.floor(image.width * scale)), height = Math.max(1, Math.floor(image.height * scale));
  const data = new Uint8ClampedArray(width * height * 4);
  // Bilinear sampling in premultiplied alpha avoids dark fringes on transparent
  // screenshots. Work is bounded by the preview size, not the source size.
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const sx = Math.max(0, Math.min(image.width - 1, (x + 0.5) * image.width / width - 0.5));
    const sy = Math.max(0, Math.min(image.height - 1, (y + 0.5) * image.height / height - 0.5));
    const left = Math.floor(sx), top = Math.floor(sy), dx = sx - left, dy = sy - top;
    const a = (top * image.width + left) * 4, b = (top * image.width + Math.min(left + 1, image.width - 1)) * 4;
    const c = (Math.min(top + 1, image.height - 1) * image.width + left) * 4, d = (Math.min(top + 1, image.height - 1) * image.width + Math.min(left + 1, image.width - 1)) * 4;
    const wa = (1 - dx) * (1 - dy), wb = dx * (1 - dy), wc = (1 - dx) * dy, wd = dx * dy;
    const target = (y * width + x) * 4, source = image.data;
    const aa = source[a + 3] * wa, ab = source[b + 3] * wb, ac = source[c + 3] * wc, ad = source[d + 3] * wd;
    const alpha = aa + ab + ac + ad;
    for (let channel = 0; channel < 3; channel++) {
      const value = source[a + channel] * aa + source[b + channel] * ab + source[c + channel] * ac + source[d + channel] * ad;
      data[target + channel] = alpha ? value / alpha : 0;
    }
    data[target + 3] = alpha;
  }
  return { data, width, height };
}

/** Validate and decode a bounded first frame, then emit only inert PNG pixels. */
export async function rasterPng(bytes: Buffer, mimeType: string): Promise<{ data: Buffer; width: number; height: number }> {
  const format = Object.hasOwn(FORMATS, mimeType) ? FORMATS[mimeType] : undefined;
  if (!format) throw new Error("Unsupported image type; use /artifact save");
  if (bytes.length > IMAGE_BYTES) throw new Error("Image exceeds preview byte limit; use /artifact save");
  let metadata: { width: number; height: number; type?: string; images?: { width: number; height: number }[] };
  if (format === "avif") metadata = avifMetadata(bytes);
  else {
    try { metadata = imageSize(bytes); }
    catch { throw new Error("Image bytes do not match the declared raster type"); }
  }
  // image-size names the JPEG format "jpg"; the decoder calls it "jpeg".
  if (metadata.type !== (format === "jpeg" ? "jpg" : format)) throw new Error("Image bytes do not match the declared raster type");
  checkSize(metadata.width, metadata.height);
  for (const image of metadata.images ?? []) checkSize(image.width, image.height);
  const decoded = format === "gif" ? decodeGif(bytes) : format === "webp" ? await decodeWebp(bytes, metadata.width, metadata.height) : await decodeImage(format, bytes);
  checkSize(decoded.width, decoded.height);
  if (decoded.data.length !== decoded.width * decoded.height * 4) throw new Error("Invalid decoded image byte count");
  const image = resize(decoded);
  const data = await encodeImage(image);
  if (data.length > IMAGE_BYTES) throw new Error("Converted image exceeds preview limit; use /artifact save");
  return { data, width: image.width, height: image.height };
}
