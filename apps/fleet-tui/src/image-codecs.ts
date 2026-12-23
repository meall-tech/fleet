/// <reference path="./wasm.d.ts" />
import { readFile } from "node:fs/promises";
import decodePng, { init as initPngDecode } from "@jsquash/png/decode.js";
import encodePng, { init as initPngEncode } from "@jsquash/png/encode.js";
import decodeJpeg, { init as initJpeg } from "@jsquash/jpeg/decode.js";
import decodeWebp, { init as initWebp } from "@jsquash/webp/decode.js";
import decodeAvif, { init as initAvif } from "@jsquash/avif/decode.js";

// Literal file imports let Bun embed these assets in --compile executables.
// They must be conditional: Node/tsx cannot statically import WASM as files.
// Node uses the very same package assets, without a custom WASM loader.
const assets = {
  png: () => import("@jsquash/png/codec/pkg/squoosh_png_bg.wasm", { with: { type: "file" } }),
  jpeg: () => import("@jsquash/jpeg/codec/dec/mozjpeg_dec.wasm", { with: { type: "file" } }),
  webp: () => import("@jsquash/webp/codec/dec/webp_dec.wasm", { with: { type: "file" } }),
  avif: () => import("@jsquash/avif/codec/dec/avif_dec.wasm", { with: { type: "file" } }),
};
const paths = {
  png: "@jsquash/png/codec/pkg/squoosh_png_bg.wasm",
  jpeg: "@jsquash/jpeg/codec/dec/mozjpeg_dec.wasm",
  webp: "@jsquash/webp/codec/dec/webp_dec.wasm",
  avif: "@jsquash/avif/codec/dec/avif_dec.wasm",
};
type Codec = keyof typeof assets;
const ready: Partial<Record<Codec, Promise<void>>> = {};
async function initialize(codec: Codec): Promise<void> {
  const path = process.versions.bun
    ? (await assets[codec]()).default
    : new URL(import.meta.resolve(paths[codec]));
  const bytes = await readFile(path);
  if (codec === "png") {
    const module = await WebAssembly.compile(bytes as Uint8Array<ArrayBuffer>);
    await initPngDecode(module);
    await initPngEncode(module);
  } else {
    // Emscripten accepts wasmBinary, avoiding its environment-specific fetch/fs
    // path resolution. The published jSquash types omit this standard option.
    const options = { noInitialRun: true, ...{ wasmBinary: bytes } };
    await ({ jpeg: initJpeg, webp: initWebp, avif: initAvif }[codec])(options);
  }
}
export async function decodeImage(codec: Codec, bytes: Buffer): Promise<ImageData> {
  await (ready[codec] ??= initialize(codec));
  // The codecs accept byte views as well as ArrayBuffers; keep Buffer's exact
  // offset/length rather than copying or passing its entire backing allocation.
  const decode = { png: decodePng, jpeg: decodeJpeg, webp: decodeWebp, avif: decodeAvif }[codec] as unknown as (bytes: Uint8Array) => Promise<ImageData>;
  return decode(bytes);
}
export async function encodeImage(image: Pick<ImageData, "data" | "width" | "height">): Promise<Buffer> {
  await (ready.png ??= initialize("png"));
  return Buffer.from(await encodePng(image as ImageData));
}
