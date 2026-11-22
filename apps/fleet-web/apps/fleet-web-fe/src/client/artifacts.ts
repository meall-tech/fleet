import type { WireImage } from "@sdk/api";

export interface ArtifactContext {
  deviceId: string;
  sessionId: string;
  agentId: number;
}

/** Only opaque artifact identities are accepted; never a source path or proxy URL. */
export function artifactUrl(context: ArtifactContext, id: string, download = false): string {
  if (!/^[a-f0-9]{32}$/.test(id)) throw new Error("Invalid artifact identity");
  return `/api/devices/${encodeURIComponent(context.deviceId)}/v1/sessions/${encodeURIComponent(context.sessionId)}/agents/${context.agentId}/artifacts/${encodeURIComponent(id)}/content${download ? "?download=1" : ""}`;
}

export function artifactReference(href: string, context?: ArtifactContext): string | undefined {
  if (!href.startsWith("fleet-artifact:")) return href;
  if (!context) return undefined;
  try { return artifactUrl(context, href.slice("fleet-artifact:".length)); }
  catch { return undefined; }
}

const wireImageHeaderBytes = 64 * 1024;
const wireImageMaxPixels = 32_000_000;
const jpegFrameMarkers = new Set([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf]);

/** Inspect raster headers only: never ask a browser decoder to discover dimensions. */
function boundedWireRaster(header: Uint8Array, byteLength: number, mimeType: string): boolean {
  const view = new DataView(header.buffer, header.byteOffset, header.byteLength);
  const matches = (offset: number, bytes: readonly number[]) =>
    offset + bytes.length <= header.length && bytes.every((byte, index) => header[offset + index] === byte);
  const dimensions = (width: number, height: number) =>
    Number.isInteger(width) && Number.isInteger(height) && width > 0 && height > 0
    && width <= Math.floor(wireImageMaxPixels / height);

  if (mimeType === "image/png") {
    if (header.length < 33 || !matches(0, [137, 80, 78, 71, 13, 10, 26, 10])
      || view.getUint32(8) !== 13 || !matches(12, [73, 72, 68, 82])) return false;
    const depths: Record<number, readonly number[]> = { 0: [1, 2, 4, 8, 16], 2: [8, 16], 3: [1, 2, 4, 8], 4: [8, 16], 6: [8, 16] };
    return !!depths[header[25]]?.includes(header[24]) && header[26] === 0 && header[27] === 0 && header[28] <= 1
      && dimensions(view.getUint32(16), view.getUint32(20));
  }
  if (mimeType === "image/gif") {
    if (header.length < 13 || (!matches(0, [71, 73, 70, 56, 55, 97]) && !matches(0, [71, 73, 70, 56, 57, 97]))) return false;
    const paletteBytes = header[10] & 0x80 ? 3 * 2 ** ((header[10] & 7) + 1) : 0;
    return 13 + paletteBytes < byteLength && dimensions(view.getUint16(6, true), view.getUint16(8, true));
  }
  if (mimeType === "image/jpeg") {
    if (!matches(0, [0xff, 0xd8])) return false;
    let offset = 2;
    while (offset + 4 <= header.length) {
      if (header[offset++] !== 0xff) return false;
      while (offset < header.length && header[offset] === 0xff) offset++;
      if (offset >= header.length) return false;
      const marker = header[offset++];
      if (marker === 0xd9 || marker === 0xda || marker === 0x00 || marker === 0xd8) return false;
      if (marker === 0x01 || marker >= 0xd0 && marker <= 0xd7) continue;
      if (offset + 2 > header.length) return false;
      const length = view.getUint16(offset);
      if (length < 2 || offset + length > header.length) return false;
      if (jpegFrameMarkers.has(marker)) {
        if (length < 11 || header[offset + 7] === 0 || length !== 8 + 3 * header[offset + 7]
          || ![8, 12, 16].includes(header[offset + 2])) return false;
        return dimensions(view.getUint16(offset + 5), view.getUint16(offset + 3));
      }
      offset += length;
    }
    return false;
  }
  if (mimeType === "image/webp") {
    if (header.length < 20 || !matches(0, [82, 73, 70, 70]) || !matches(8, [87, 69, 66, 80])
      || view.getUint32(4, true) + 8 !== byteLength) return false;
    const length = view.getUint32(16, true);
    if (20 + length + (length & 1) > byteLength) return false;
    if (matches(12, [86, 80, 56, 88])) {
      if (length !== 10 || header.length < 30 || (header[20] & 0xc1) !== 0 || header[21] !== 0 || header[22] !== 0 || header[23] !== 0) return false;
      const uint24 = (offset: number) => header[offset] + header[offset + 1] * 256 + header[offset + 2] * 65536;
      return dimensions(1 + uint24(24), 1 + uint24(27));
    }
    if (matches(12, [86, 80, 56, 32])) {
      if (length < 10 || header.length < 30 || (header[20] & 1) !== 0 || !matches(23, [0x9d, 0x01, 0x2a])) return false;
      return dimensions(view.getUint16(26, true) & 0x3fff, view.getUint16(28, true) & 0x3fff);
    }
    if (matches(12, [86, 80, 56, 76])) {
      if (length < 5 || header.length < 25 || header[20] !== 0x2f) return false;
      const bits = view.getUint32(21, true);
      return (bits >>> 29) === 0 && dimensions((bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1);
    }
  }
  return false;
}

/**
 * GIF frames and extended WebP bitstreams can disagree with their canvas header.
 * Skip compressed payloads by length; inspect at most 64 KiB of container metadata.
 */
function boundedWireFrames(data: string, byteLength: number, mimeType: string, header: Uint8Array): boolean {
  if (mimeType !== "image/gif" && mimeType !== "image/webp") return true;
  let budget = wireImageHeaderBytes;
  const read = (offset: number, length: number): Uint8Array | undefined => {
    if (!Number.isInteger(offset) || offset < 0 || length < 1 || offset + length > byteLength) return undefined;
    const start = Math.floor(offset / 3) * 4;
    const end = Math.min(data.length, Math.ceil((offset + length) / 3) * 4);
    budget -= (end - start) * 3 / 4;
    if (budget < 0) return undefined;
    const bytes = atob(data.slice(start, end));
    const skip = offset % 3;
    return Uint8Array.from(bytes.slice(skip, skip + length), (character) => character.charCodeAt(0));
  };
  const uint16 = (bytes: Uint8Array, offset: number) => bytes[offset] + bytes[offset + 1] * 256;
  const uint24 = (bytes: Uint8Array, offset: number) => bytes[offset] + bytes[offset + 1] * 256 + bytes[offset + 2] * 65536;
  if (mimeType === "image/gif") {
    const width = uint16(header, 6);
    const height = uint16(header, 8);
    let offset = 13 + (header[10] & 0x80 ? 3 * 2 ** ((header[10] & 7) + 1) : 0);
    let frames = 0;
    while (offset < byteLength) {
      const kind = read(offset++, 1)?.[0];
      if (kind === 0x3b) return frames > 0 && offset === byteLength;
      if (kind === 0x2c) {
        const frame = read(offset, 9);
        if (!frame) return false;
        const frameWidth = uint16(frame, 4);
        const frameHeight = uint16(frame, 6);
        if (frameWidth === 0 || frameHeight === 0 || uint16(frame, 0) + frameWidth > width
          || uint16(frame, 2) + frameHeight > height) return false;
        offset += 9 + (frame[8] & 0x80 ? 3 * 2 ** ((frame[8] & 7) + 1) : 0);
        const codeSize = read(offset++, 1)?.[0];
        if (codeSize === undefined || codeSize < 2 || codeSize > 8) return false;
        frames++;
      } else if (kind === 0x21) {
        if (!read(offset++, 1)) return false;
      } else return false;
      // Image data and extension payloads both use length-prefixed sub-blocks.
      while (true) {
        const length = read(offset++, 1)?.[0];
        if (length === undefined || offset + length > byteLength) return false;
        if (length === 0) break;
        offset += length;
      }
    }
    return false;
  }
  const extended = header[15] === 0x58;
  const canvasWidth = extended ? 1 + uint24(header, 24) : undefined;
  const canvasHeight = extended ? 1 + uint24(header, 27) : undefined;
  let frames = 0;
  const chunks = (start: number, end: number, width?: number, height?: number, animationFrame = false): boolean => {
    let offset = start;
    let images = 0;
    while (offset < end) {
      const chunk = read(offset, 8);
      if (!chunk) return false;
      const length = new DataView(chunk.buffer, chunk.byteOffset, chunk.byteLength).getUint32(4, true);
      const payload = offset + 8;
      const next = payload + length + (length & 1);
      if (next > end) return false;
      const kind = String.fromCharCode(...chunk.subarray(0, 4));
      if (kind === "ANMF") {
        if (!extended || animationFrame || length < 16) return false;
        const frame = read(payload, 16);
        if (!frame || (frame[15] & 0xfc) !== 0) return false;
        const frameWidth = 1 + uint24(frame, 6);
        const frameHeight = 1 + uint24(frame, 9);
        if (2 * uint24(frame, 0) + frameWidth > canvasWidth!
          || 2 * uint24(frame, 3) + frameHeight > canvasHeight!
          || !chunks(payload + 16, payload + length, frameWidth, frameHeight, true)) return false;
        frames++;
      } else if (kind === "VP8 " || kind === "VP8L") {
        const bits = read(payload, kind === "VP8 " ? 10 : 5);
        if (!bits || length < bits.length) return false;
        let imageWidth: number;
        let imageHeight: number;
        if (kind === "VP8 ") {
          if ((bits[0] & 1) !== 0 || bits[3] !== 0x9d || bits[4] !== 0x01 || bits[5] !== 0x2a) return false;
          imageWidth = uint16(bits, 6) & 0x3fff;
          imageHeight = uint16(bits, 8) & 0x3fff;
        } else {
          if (bits[0] !== 0x2f || (bits[4] & 0xe0) !== 0) return false;
          const packed = new DataView(bits.buffer, bits.byteOffset, bits.byteLength).getUint32(1, true);
          imageWidth = (packed & 0x3fff) + 1;
          imageHeight = ((packed >>> 14) & 0x3fff) + 1;
        }
        if (imageWidth < 1 || imageHeight < 1 || imageWidth > Math.floor(wireImageMaxPixels / imageHeight)
          || width !== undefined && (imageWidth !== width || imageHeight !== height)) return false;
        images++;
        if (!animationFrame) frames++;
      } else if (kind === "VP8X") {
        if (offset !== 12 || animationFrame) return false;
      } else if (animationFrame && kind !== "ALPH") return false;
      offset = next;
    }
    return offset === end && (!animationFrame || images === 1);
  };
  return chunks(12, byteLength, canvasWidth, canvasHeight) && frames > 0;
}

/** Wire images need bounded bytes AND trusted dimensions before receiving any image URL. */
export function wireImageUrl(image: WireImage): string | undefined {
  if (!/^image\/(png|jpeg|gif|webp)$/.test(image.mimeType) || image.data.length > 24 * 1024 * 1024
    || image.data.length % 4 === 1 || !/^[a-zA-Z0-9+/]*={0,2}$/.test(image.data)
    || image.data.includes("=") && image.data.length % 4 !== 0) return undefined;
  const padding = image.data.endsWith("==") ? 2 : image.data.endsWith("=") ? 1 : 0;
  const byteLength = Math.floor(image.data.length * 3 / 4) - padding;
  // Decode a bounded prefix, even for a highly compressed decompression bomb.
  const headerBytes = image.mimeType === "image/jpeg" ? 3 * Math.floor(wireImageHeaderBytes / 3)
    : image.mimeType === "image/png" ? 33 : image.mimeType === "image/gif" ? 13 : 30;
  const encodedHeader = image.data.slice(0, 4 * Math.ceil(headerBytes / 3));
  try {
    const header = Uint8Array.from(atob(encodedHeader), (character) => character.charCodeAt(0));
    if (!boundedWireRaster(header, byteLength, image.mimeType)
      || !boundedWireFrames(image.data, byteLength, image.mimeType, header)) return undefined;
  } catch { return undefined; }
  return `data:${image.mimeType};base64,${image.data}`;
}

const passiveMediaTypes: Record<string, RegExp> = {
  image: /^image\/(?:png|jpeg|gif|webp)$/,
  video: /^video\/(?:mp4|webm|ogg)$/,
  audio: /^audio\/(?:mpeg|mp4|ogg|wav|x-wav|webm|flac)$/,
  pdf: /^application\/pdf$/,
};

/** Metadata cannot promote an active MIME type into an inline media element. */
export function passivePresentation(artifact: { presentation: string; mimeType: string; name: string }): string {
  if (/(?:html|svg|xml)/i.test(artifact.mimeType) || /\.(?:html?|svg|xhtml)$/i.test(artifact.name)) return "text";
  if (artifact.presentation === "text") return "text";
  return passiveMediaTypes[artifact.presentation]?.test(artifact.mimeType) ? artifact.presentation : "download";
}

export const textPreviewLimit = 128 * 1024;

/** Read at most the preview bound even when an upstream ignores Range. */
export async function artifactText(url: string, signal: AbortSignal): Promise<{ text: string; truncated: boolean }> {
  const response = await fetch(url, { signal, headers: { Range: `bytes=0-${textPreviewLimit}` } });
  if (response.status === 416 && response.headers.get("content-range") === "bytes */0") return { text: "", truncated: false };
  if (!response.ok) throw new Error(`Preview unavailable (${response.status})`);
  const reader = response.body?.getReader();
  if (!reader) return { text: "", truncated: false };
  const decoder = new TextDecoder();
  let text = "";
  let bytes = 0;
  let truncated = false;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      const remaining = textPreviewLimit - bytes;
      text += decoder.decode(value.subarray(0, remaining), { stream: true });
      bytes += Math.min(value.byteLength, remaining);
      if (value.byteLength > remaining) { truncated = true; break; }
    }
    text += decoder.decode();
  } finally {
    await reader.cancel();
    reader.releaseLock();
  }
  const total = response.headers.get("content-range")?.match(/\/(\d+)$/)?.[1];
  if (total !== undefined) truncated = Number(total) > bytes;
  else if (response.headers.has("content-length")) truncated ||= Number(response.headers.get("content-length")) > bytes;
  return { text, truncated };
}
