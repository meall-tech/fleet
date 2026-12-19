// App-owned asynchronous work. Rendering only reads these stable components.
import { createHash } from "node:crypto";
import { mkdtemp, open, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn } from "node:child_process";
// sharp is a native addon. In the deno-compiled TUI binary (#174) it cannot
// always load (libvips resolution from the extracted addon), so it is imported
// lazily: checkout mode behaves exactly as before, and a binary that cannot
// load sharp degrades to a clear error for non-PNG/oversized previews while
// small PNGs (kept byte-for-byte) still render. Set once at first use.
let sharpModule: import("sharp").SharpConstructor | undefined;
async function sharpOrUndefined() {
  if (sharpModule !== undefined) return sharpModule;
  try {
    sharpModule = (await import("sharp")).default;
  } catch (error) {
    console.error(
      `Image conversion unavailable (sharp failed to load: ${error instanceof Error ? error.message.split("\n")[0] : error}); ` +
        "small PNG previews still render",
    );
    sharpModule = null as unknown as import("sharp").SharpConstructor;
  }
  return sharpModule || undefined;
}
import { Image, getCapabilities, type Component } from "@earendil-works/pi-tui";
import { Lexer, walkTokens } from "marked";
import { isArtifactId, parseArtifactUri, type ArtifactMetadata } from "../../fleet-sdk/src/artifacts.ts";
import type { WireImage } from "../../fleet-sdk/src/api.ts";
import type { TranscriptItem } from "../../fleet-sdk/src/transcript.ts";
import { c } from "./theme.ts";

const IMAGE_BYTES = 12 * 1024 * 1024;
const CACHE_BYTES = 32 * 1024 * 1024;
const PIXELS = 24_000_000;
const FILE_BYTES = 512 * 1024 * 1024;
const RASTERS = new Set(["image/png", "image/jpeg", "image/gif", "image/webp", "image/avif"]);
const RASTER_FORMATS: Record<string, string> = { "image/png": "png", "image/jpeg": "jpeg", "image/gif": "gif", "image/webp": "webp", "image/avif": "heif" };
export function artifactId(value: string): string | undefined {
  return parseArtifactUri(value) ?? (isArtifactId(value) ? value : undefined);
}
/** Parse markdown tokens; never interpret a reference as a path or remote URL. */
export function artifactReferences(text: string): string[] {
  const found = new Set<string>();
  walkTokens(Lexer.lex(text), (token) => {
    if ((token.type === "image" || token.type === "link") && token.href.startsWith("fleet-artifact:")) {
      const id = artifactId(token.href);
      if (id) found.add(id);
    }
  });
  return [...found];
}
/** Untrusted metadata and candidate output must never issue terminal control sequences. */
export function terminalText(value: string): string {
  return value.replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g, (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`);
}
export interface Preview { metadata?: ArtifactMetadata; image?: Component; state: string }
interface Entry extends Preview { cost: number }
interface Context { key: string; handle: ArtifactTransport; generation: number; signal: AbortSignal }
export interface ArtifactTransport {
  artifact(id: string): Promise<ArtifactMetadata>;
  openArtifact(id: string, options?: { signal?: AbortSignal }): Promise<Response>;
}

async function readBytes(response: Response, limit: number, signal: AbortSignal): Promise<Buffer> {
  if (!response.ok) throw new Error(`Artifact download failed (${response.status})`);
  if (Number(response.headers.get("content-length")) > limit) {
    await response.body?.cancel();
    throw new Error("Image exceeds preview byte limit; use /artifact save");
  }
  const chunks: Uint8Array[] = [];
  let size = 0;
  const reader = response.body?.getReader();
  if (!reader) throw new Error("Artifact response has no body");
  try {
    while (true) {
      signal.throwIfAborted();
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) throw new Error("Image exceeds preview byte limit; use /artifact save");
      chunks.push(value);
    }
  } finally { await reader.cancel().catch(() => {}); reader.releaseLock(); }
  return Buffer.concat(chunks, size);
}

export async function rasterPreview(bytes: Buffer, mimeType: string): Promise<{ image: Component; cost: number }> {
  if (!RASTERS.has(mimeType)) throw new Error("Unsupported image type; use /artifact save");
  if (bytes.length > IMAGE_BYTES) throw new Error("Image exceeds preview byte limit; use /artifact save");
  const sharpFactory = await sharpOrUndefined();
  if (!sharpFactory) throw new Error("Image conversion unavailable: sharp is not installed; small PNGs render natively");
  // First frame only; decoded input and output dimensions are bounded, including animated files.
  const pipeline = sharpFactory(bytes, { limitInputPixels: PIXELS, animated: false, sequentialRead: true });
  const metadata = await pipeline.metadata();
  if (metadata.format !== RASTER_FORMATS[mimeType]) throw new Error("Image bytes do not match the declared raster type");
  if (!metadata.width || !metadata.height || metadata.width * metadata.height > PIXELS)
    throw new Error("Image exceeds decoded pixel limit; use /artifact save");
  // pi-tui natively consumes PNG. Keep small PNGs byte-for-byte; sharp converts
  // common raster formats (and downsizes oversized PNGs), never SVG/HTML.
  const native = mimeType === "image/png" && metadata.format === "png" && metadata.width <= 1600 && metadata.height <= 1200;
  const { data, info } = native
    ? { data: bytes, info: { width: metadata.width, height: metadata.height } }
    : await pipeline.resize({ width: 1600, height: 1200, fit: "inside", withoutEnlargement: true }).png().toBuffer({ resolveWithObject: true });
  if (data.length > IMAGE_BYTES) throw new Error("Converted image exceeds preview limit; use /artifact save");
  return {
    image: new Image(data.toString("base64"), "image/png", { fallbackColor: c.muted }, { maxWidthCells: 100, maxHeightCells: 30 }, { widthPx: info.width, heightPx: info.height }),
    cost: Math.ceil(data.length * 4 / 3) + info.width * info.height * 4,
  };
}

export class ArtifactCache {
  private context?: Context;
  private controller = new AbortController();
  private generation = 0;
  private entries = new Map<string, Entry>();
  private queued = new Set<string>();
  private pending = new Set<string>();
  private tasks: (() => Promise<void>)[] = [];
  private active = 0;
  private cost = 0;
  private admitted = 0;
  private wireKeys = new WeakMap<WireImage, string>();
  constructor(private changed: () => void, private nativeImages = () => getCapabilities().images === "kitty") {}
  attach(key: string, handle: ArtifactTransport) {
    this.detach();
    this.context = { key, handle, generation: this.generation, signal: this.controller.signal };
  }
  detach() {
    this.controller.abort();
    this.controller = new AbortController();
    this.generation++;
    this.context = undefined;
    this.entries.clear();
    this.queued.clear();
    this.pending.clear();
    this.tasks = [];
    this.cost = 0;
    this.admitted = 0;
  }
  private valid(context: Context) { return context.generation === this.generation && !context.signal.aborted; }
  private put(key: string, entry: Entry, context: Context) {
    if (!this.valid(context)) return;
    this.cost -= this.entries.get(key)?.cost ?? 0;
    this.entries.delete(key);
    this.entries.set(key, entry);
    this.cost += entry.cost;
    while (this.entries.size > 48 || this.cost > CACHE_BYTES) {
      const oldest = this.entries.keys().next().value!;
      this.cost -= this.entries.get(oldest)!.cost;
      this.entries.delete(oldest);
    }
    this.changed();
  }
  private schedule(key: string, work: () => Promise<void>) {
    // Total automatic work per attachment is bounded too: a huge history cannot churn the cache.
    if (this.queued.has(key) || this.admitted >= 96) return;
    this.admitted++;
    this.queued.add(key);
    const context = this.context!;
    this.pending.add(key);
    this.tasks.push(async () => {
      try { await work(); }
      finally { if (this.valid(context)) this.pending.delete(key); }
    });
    this.drain();
  }
  private drain() {
    while (this.active < 2 && this.tasks.length) {
      const task = this.tasks.shift()!;
      this.active++;
      void task().finally(() => { this.active--; this.drain(); });
    }
  }
  lookup(id: string, hash?: string): Preview | undefined {
    const key = `artifact:${id}:${hash ?? "reference"}`;
    return this.entries.get(key) ?? (this.pending.has(key) ? { state: "Loading preview…" } : this.queued.has(key) ? { state: "Preview evicted to keep memory bounded; use /artifact save" } : this.admitted >= 96 ? { state: "Automatic preview limit reached; use /artifact save" } : undefined);
  }
  wire(image: WireImage): Preview | undefined {
    const key = this.wireKey(image);
    return this.entries.get(key) ?? (this.pending.has(key) ? { state: "Loading image…" } : this.queued.has(key) ? { state: "Image preview evicted to keep memory bounded" } : this.admitted >= 96 ? { state: "Automatic image preview limit reached" } : undefined);
  }
  private wireKey(image: WireImage) {
    let key = this.wireKeys.get(image);
    if (!key) {
      key = `wire:${createHash("sha256").update(image.mimeType).update(image.data).digest("hex")}`;
      this.wireKeys.set(image, key);
    }
    return key;
  }
  request(id: string, metadata?: ArtifactMetadata) {
    const context = this.context;
    if (!context) return;
    const key = `artifact:${id}:${metadata?.sha256 ?? "reference"}`;
    if (this.entries.has(key)) return;
    this.schedule(key, async () => {
      let resolved = metadata;
      try {
        if (!this.valid(context)) return;
        // Metadata references always resolve through the captured core/agent, never the filesystem.
        const meta = resolved = metadata ?? await context.handle.artifact(id);
        if (!this.valid(context)) return;
        if (meta.presentation !== "image" || !this.nativeImages()) {
          this.put(key, { metadata: meta, state: meta.presentation === "image" ? "Inline images unavailable in this terminal/alternate screen" : "Save or open locally", cost: 0 }, context);
          return;
        }
        if (meta.size > IMAGE_BYTES) throw new Error("Image exceeds preview byte limit; use /artifact save");
        const bytes = await readBytes(await context.handle.openArtifact(id, { signal: context.signal }), IMAGE_BYTES, context.signal);
        if (bytes.length !== meta.size || createHash("sha256").update(bytes).digest("hex") !== meta.sha256)
          throw new Error("Artifact integrity check failed");
        if (!this.valid(context)) return;
        const preview = await rasterPreview(bytes, meta.mimeType);
        this.put(key, { metadata: meta, ...preview, state: "" }, context);
      } catch (error) {
        this.put(key, { metadata: resolved, state: (error as Error).message, cost: 0 }, context);
      }
    });
  }
  requestWire(image: WireImage) {
    const context = this.context;
    if (!context) return;
    const key = this.wireKey(image);
    if (this.entries.has(key)) return;
    this.schedule(key, async () => {
      try {
        if (!this.valid(context)) return;
        if (!this.nativeImages()) throw new Error("Inline images unavailable in this terminal/alternate screen");
        if (image.data.length > Math.ceil(IMAGE_BYTES * 4 / 3)) throw new Error("Image exceeds preview byte limit");
        const preview = await rasterPreview(Buffer.from(image.data, "base64"), image.mimeType);
        this.put(key, { ...preview, state: "" }, context);
      } catch (error) { this.put(key, { state: (error as Error).message, cost: 0 }, context); }
    });
  }
  sync(items: readonly TranscriptItem[]) {
    for (const item of items) {
      if (item.kind === "artifact") this.request(item.artifact.id, item.artifact);
      if ("images" in item) for (const image of item.images ?? []) this.requestWire(image);
      if (item.kind === "tool") for (const image of item.call.images ?? []) this.requestWire(image);
      const texts = item.kind === "assistant" ? item.blocks.flatMap((block) => {
        if (block.type === "tool") { for (const image of block.call.images ?? []) this.requestWire(image); return [block.call.result ?? block.call.output ?? ""]; }
        return block.type === "text" ? [block.text] : [];
      }) : item.kind === "tool" ? [item.call.result ?? item.call.output ?? ""] : "text" in item && item.text ? [item.text] : [];
      for (const text of texts) for (const id of artifactReferences(text)) this.request(id);
    }
  }
}

/** Stream exact authenticated bytes into a private local snapshot before any external viewer. */
export async function saveArtifact(handle: ArtifactTransport, id: string, signal: AbortSignal): Promise<string> {
  const metadata = await handle.artifact(id);
  signal.throwIfAborted();
  if (metadata.size > FILE_BYTES) throw new Error("Artifact exceeds 512 MiB local-download limit");
  const directory = await mkdtemp(join(tmpdir(), "fleet-artifact-"));
  const filename = metadata.name.replace(/[^A-Za-z0-9._-]/g, "_").replace(/^\.+/, "").slice(0, 160) || "artifact";
  const path = join(directory, filename);
  try {
    const file = await open(path, "wx", 0o600);
    try {
      const response = await handle.openArtifact(id, { signal });
      if (!response.ok || !response.body) throw new Error(`Artifact download failed (${response.status})`);
      const reader = response.body.getReader();
      const hash = createHash("sha256");
      let size = 0;
      try {
        while (true) {
          signal.throwIfAborted();
          const { done, value } = await reader.read();
          if (done) break;
          size += value.byteLength;
          if (size > FILE_BYTES || size > metadata.size) throw new Error("Artifact exceeds declared size");
          hash.update(value);
          let offset = 0;
          while (offset < value.byteLength) offset += (await file.write(value, offset)).bytesWritten;
        }
      } finally { await reader.cancel().catch(() => {}); reader.releaseLock(); }
      if (size !== metadata.size || hash.digest("hex") !== metadata.sha256) throw new Error("Artifact integrity check failed");
      signal.throwIfAborted();
      await file.sync();
    } finally { await file.close(); }
    return path;
  } catch (error) { await rm(directory, { recursive: true, force: true }); throw error; }
}
export function openLocalArtifact(path: string): Promise<void> {
  const command = process.platform === "darwin" ? "open" : process.platform === "win32" ? "explorer.exe" : "xdg-open";
  return new Promise((resolve, reject) => {
    const child = spawn(command, [path], { shell: false, stdio: "ignore" });
    child.once("error", reject);
    child.once("exit", (code) => code === 0 ? resolve() : reject(new Error(`Local opener exited ${code}`)));
  });
}
