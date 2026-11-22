import { constants, type BigIntStats } from "node:fs";
import { lstat, mkdir, open, readdir, rename, unlink, type FileHandle } from "node:fs/promises";
import { createHash, randomBytes } from "node:crypto";
import { basename, isAbsolute, join, relative, resolve, sep } from "node:path";
import { homedir } from "node:os";
import type { Readable } from "node:stream";
import { defineDoc, type ConversationId, type Harness } from "@earendil-works/pi-durable";
import type { Context } from "@earendil-works/chord/context";
import { isArtifactId, isArtifactMetadata, type ArtifactMetadata } from "../../fleet-sdk/src/artifacts.js";
import { ApiFault, invalid, notFound } from "./errors.js";

export type ArtifactLedger = {
  items: Record<string, ArtifactMetadata>;
  receipts: Record<string, string>;
};
export const Artifacts = defineDoc<ArtifactLedger>({
  kind: "fleet.artifacts", version: 1, scope: "conversation", history: "rewindable", fork: "asOf",
  initial: () => ({ items: {}, receipts: {} }),
  checkpointWhen: () => false,
});

export interface ArtifactPublicationInput {
  sessionId: string;
  agentId: number;
  cwd: string;
  path?: string;
  bytes?: Uint8Array;
  name?: string;
  caption?: string;
  receiptKey: string;
}
export interface ArtifactStoreOptions {
  maxBytes?: number;
  maxSessionBytes?: number;
  maxImagePixels?: number;
  maxConcurrentPublications?: number;
  maxConcurrentDownloads?: number;
  /** Additional private roots that must never be published. */
  deniedRoots?: string[];
}
interface State { tail: Promise<void>; publications: number; downloads: number }
const states = new Map<string, State>();
const HEADER_BYTES = 64 * 1024;
const noFollow = constants.O_NOFOLLOW ?? 0;
const isMissing = (error: unknown): boolean => error instanceof Error && "code" in error && error.code === "ENOENT";
const inside = (root: string, path: string): boolean => {
  const r = relative(root, path);
  return r === "" || r !== ".." && !r.startsWith(`..${sep}`) && !isAbsolute(r);
};
const forbiddenPart = /^(?:\.env(?:\..*)?|\.ssh|\.aws|\.azure|\.gnupg|\.kube|\.fleet|\.dpi|\.pi|\.codex|\.claude|\.netrc|\.npmrc|\.pypirc|\.git-credentials|backend\.env|auth\.json|\.?credentials?(?:\..*)?|secrets?(?:\..*)?|id_(?:rsa|dsa|ecdsa|ed25519)(?:\.pub)?|.*\.(?:pem|key|p12|pfx))$/i;
const secretContent = /-----BEGIN (?:[A-Z ]*PRIVATE KEY|PGP PRIVATE KEY BLOCK)-----|(?:^|[\r\n])\s*(?:AWS_SECRET_ACCESS_KEY|OPENAI_API_KEY|ANTHROPIC_API_KEY|GITHUB_TOKEN|FLEET_TOKEN)\s*[=:]|\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{40,}|sk-(?:proj-)?[A-Za-z0-9_-]{32,}|AKIA[A-Z0-9]{16})\b/;

/**
 * On Linux every component is opened relative to the preceding directory descriptor via
 * /proc/self/fd, with O_NOFOLLOW. Renaming a parent cannot redirect a subsequent open.
 * Other platforms use lstat + O_NOFOLLOW and cannot promise race-free parent confinement.
 * Neither platform protects against a hostile same-UID writer modifying an already-open file.
 */
async function openDirectory(path: string): Promise<FileHandle> {
  const absolute = resolve(path);
  if (process.platform !== "linux") {
    let current = resolve(sep);
    for (const part of absolute.split(sep).filter(Boolean)) {
      current = join(current, part);
      if (!(await lstat(current)).isDirectory()) throw invalid("Artifact directory must not contain symlinks");
    }
    return open(absolute, constants.O_RDONLY | constants.O_DIRECTORY | noFollow);
  }
  let directory = await open(sep, constants.O_RDONLY | constants.O_DIRECTORY | noFollow);
  try {
    for (const component of absolute.split(sep).filter(Boolean)) {
      const next = await open(`/proc/self/fd/${directory.fd}/${component}`, constants.O_RDONLY | constants.O_DIRECTORY | noFollow);
      await directory.close();
      directory = next;
    }
    return directory;
  } catch (error) {
    await directory.close();
    throw error;
  }
}
async function sourceFile(cwd: string, path: string): Promise<FileHandle> {
  // Absolute workspace filenames (for example browser-generated downloads) still walk
  // from cwd's descriptor; no absolute open of untrusted input is performed.
  path = isAbsolute(path) ? relative(resolve(cwd), path) : path;
  const parts = path.split(/[\\/]/);
  if (!path || path.includes("\0") || isAbsolute(path) || path.includes("\\")
    || parts.some((part) => !part || part === "." || part === ".." || forbiddenPart.test(part)))
    throw invalid("Artifact path must name a non-credential file beneath the agent cwd");
  let directory = await openDirectory(cwd);
  try {
    for (let index = 0; index < parts.length - 1; index++) {
      const component = parts[index]!;
      const nextPath = process.platform === "linux" ? `/proc/self/fd/${directory.fd}/${component}` : join(cwd, ...parts.slice(0, index + 1));
      if (process.platform !== "linux" && !(await lstat(nextPath)).isDirectory()) throw invalid("Artifact path contains a symlink");
      const next = await open(nextPath, constants.O_RDONLY | constants.O_DIRECTORY | noFollow);
      await directory.close();
      directory = next;
    }
    const final = process.platform === "linux" ? `/proc/self/fd/${directory.fd}/${parts.at(-1)}` : resolve(cwd, path);
    // O_NONBLOCK prevents a malicious FIFO from hanging before the regular-file check.
    const file = await open(final, constants.O_RDONLY | noFollow | constants.O_NONBLOCK);
    const stat = await file.stat();
    if (!stat.isFile() || stat.nlink !== 1) {
      await file.close();
      throw invalid("Only regular, non-hard-linked artifact files may be published");
    }
    return file;
  } finally {
    await directory.close();
  }
}
const sameFile = (a: BigIntStats, b: BigIntStats) => a.dev === b.dev && a.ino === b.ino && a.size === b.size
  && a.mtimeNs === b.mtimeNs && a.ctimeNs === b.ctimeNs && b.nlink === 1n;

function displayName(input: string): string {
  const name = Buffer.from(input).toString("utf8").normalize("NFC").replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069/\\]/g, "_").trim();
  if (!name || name === "." || name === ".." || Buffer.byteLength(name) > 240) throw invalid("Artifact name must be 1–240 UTF-8 bytes");
  return name;
}

type Media = Pick<ArtifactMetadata, "mimeType" | "presentation" | "width" | "height">;
function media(header: Buffer, utf8: boolean, maxPixels: number): Media {
  const dimensions = (mimeType: string, width?: number, height?: number): Media => {
    if (width !== undefined && height !== undefined) {
      if (width < 1 || height < 1 || width * height > maxPixels) throw invalid("Artifact image dimensions exceed the preview policy");
      return { mimeType, presentation: "image", width, height };
    }
    // No trustworthy bounded dimension parse: download, never an unbounded image preview.
    return { mimeType: "application/octet-stream", presentation: "download" };
  };
  if (header.length >= 24 && header.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) && header.toString("ascii", 12, 16) === "IHDR")
    return dimensions("image/png", header.readUInt32BE(16), header.readUInt32BE(20));
  if (header.length >= 10 && /^GIF8[79]a/.test(header.toString("ascii", 0, 6)))
    return dimensions("image/gif", header.readUInt16LE(6), header.readUInt16LE(8));
  if (header.length >= 12 && header[0] === 0xff && header[1] === 0xd8) {
    let p = 2;
    while (p + 4 <= header.length) {
      if (header[p++] !== 0xff) break;
      while (header[p] === 0xff) p++;
      const marker = header[p++];
      if (marker === 0xd9 || marker === 0xda) break;
      if (marker === 0x01 || marker >= 0xd0 && marker <= 0xd7) continue;
      if (p + 2 > header.length) break;
      const length = header.readUInt16BE(p);
      if (length < 2 || p + length > header.length) break;
      if ([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf].includes(marker) && length >= 7)
        return dimensions("image/jpeg", header.readUInt16BE(p + 5), header.readUInt16BE(p + 3));
      p += length;
    }
    return dimensions("image/jpeg");
  }
  if (header.length >= 30 && header.toString("ascii", 0, 4) === "RIFF" && header.toString("ascii", 8, 12) === "WEBP") {
    const kind = header.toString("ascii", 12, 16);
    if (kind === "VP8X") return dimensions("image/webp", 1 + header.readUIntLE(24, 3), 1 + header.readUIntLE(27, 3));
    if (kind === "VP8 " && header.subarray(23, 26).equals(Buffer.from([0x9d, 0x01, 0x2a])))
      return dimensions("image/webp", header.readUInt16LE(26) & 0x3fff, header.readUInt16LE(28) & 0x3fff);
    if (kind === "VP8L" && header[20] === 0x2f) {
      const bits = header.readUInt32LE(21);
      return dimensions("image/webp", (bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1);
    }
  }
  if (header.subarray(0, 5).toString("ascii") === "%PDF-") return { mimeType: "application/pdf", presentation: "pdf" };
  if (header.length >= 12 && header.toString("ascii", 4, 8) === "ftyp") {
    const brand = header.toString("ascii", 8, 12);
    if (["isom", "iso2", "mp41", "mp42", "avc1", "M4V ", "qt  ", "dash"].includes(brand)) return { mimeType: "video/mp4", presentation: "video" };
    if (["M4A ", "M4B "].includes(brand)) return { mimeType: "audio/mp4", presentation: "audio" };
  }
  if (header.length >= 4 && header.readUInt32BE(0) === 0x1a45dfa3 && header.includes(Buffer.from("webm")))
    return { mimeType: "video/webm", presentation: "video" };
  if (header.toString("ascii", 0, 4) === "OggS") {
    if (header.includes(Buffer.from("theora"))) return { mimeType: "video/ogg", presentation: "video" };
    if (header.includes(Buffer.from("OpusHead")) || header.includes(Buffer.from("vorbis"))) return { mimeType: "audio/ogg", presentation: "audio" };
  }
  if (header.toString("ascii", 0, 4) === "RIFF" && header.toString("ascii", 8, 12) === "WAVE") return { mimeType: "audio/wav", presentation: "audio" };
  if (header.toString("ascii", 0, 3) === "ID3" || header.length >= 2 && header[0] === 0xff && (header[1] & 0xe6) === 0xe2)
    return { mimeType: "audio/mpeg", presentation: "audio" };
  if (header.toString("ascii", 0, 4) === "fLaC") return { mimeType: "audio/flac", presentation: "audio" };
  return utf8 ? { mimeType: "text/plain; charset=utf-8", presentation: "text" }
    : { mimeType: "application/octet-stream", presentation: "download" };
}

export class ArtifactStore {
  readonly root: string;
  readonly options: Required<ArtifactStoreOptions>;
  private readonly state: State;
  constructor(readonly sessionRoot: string, options: ArtifactStoreOptions = {}) {
    this.root = join(resolve(sessionRoot), "artifacts");
    this.options = {
      maxBytes: 512 * 1024 * 1024, maxSessionBytes: 2 * 1024 * 1024 * 1024,
      maxImagePixels: 32_000_000, maxConcurrentPublications: 2, maxConcurrentDownloads: 8,
      deniedRoots: [], ...options,
    };
    for (const [key, value] of Object.entries(this.options))
      if (key !== "deniedRoots" && (!Number.isSafeInteger(value) || Number(value) < 1)) throw invalid(`Invalid artifact policy ${key}`);
    this.state = states.get(this.root) ?? { tail: Promise.resolve(), publications: 0, downloads: 0 };
    states.set(this.root, this.state);
  }

  private async initialize(): Promise<void> {
    // sessionRoot is already private session storage. Reject symlinks instead of following
    // an unexpectedly replaced artifact directory; do not chmod the session's parent.
    for (const dir of [this.root, join(this.root, "blobs"), join(this.root, "receipts"), join(this.root, "staging")]) {
      await mkdir(dir, { recursive: true, mode: 0o700 });
      const handle = await openDirectory(dir);
      try { await handle.chmod(0o700); } finally { await handle.close(); }
    }
    // Persist the directory links too, including first publication in a new session.
    await this.syncDirectory(this.root);
    await this.syncDirectory(resolve(this.sessionRoot));
  }
  private receipt(input: Pick<ArtifactPublicationInput, "sessionId" | "agentId" | "receiptKey">): string {
    if (typeof input.sessionId !== "string" || !input.sessionId || !Number.isSafeInteger(input.agentId) || input.agentId < 1
      || typeof input.receiptKey !== "string" || !input.receiptKey || input.receiptKey.length > 512)
      throw invalid("Artifact publication requires a bounded stable receipt and agent context");
    return createHash("sha256").update(JSON.stringify([input.sessionId, input.agentId, input.receiptKey])).digest("hex");
  }
  private async serial<T>(fn: () => Promise<T>): Promise<T> {
    if (this.state.publications >= this.options.maxConcurrentPublications) throw new ApiFault("busy", "Too many artifact publications");
    this.state.publications++;
    const previous = this.state.tail;
    const { promise, resolve: release } = Promise.withResolvers<void>();
    this.state.tail = promise;
    try { await previous; return await fn(); }
    finally { this.state.publications--; release(); }
  }
  private denySource(input: ArtifactPublicationInput): void {
    const file = resolve(input.cwd, input.path!);
    const roots = [resolve(this.sessionRoot), ...this.options.deniedRoots.map((r) => resolve(r)),
      process.env.FLEET_HOME, process.env.FLEET_DATA_DIR,
      join(process.env.XDG_DATA_HOME ?? join(homedir(), ".local", "share"), "meall-fleet"),
      join(process.env.XDG_CONFIG_HOME ?? join(homedir(), ".config"), "meall-fleet"),
      join(homedir(), ".config", "fleet"), join(homedir(), ".local", "share", "fleet")]
      .filter((r): r is string => Boolean(r));
    if (roots.some((root) => inside(resolve(root), file)) || resolve(input.cwd).split(sep).some((part) => forbiddenPart.test(part)))
      throw invalid("Private storage and credential paths cannot be published");
  }

  /** Snapshot first, then atomically publish visibility + receipt + metadata-only entry. */
  async publish(harness: Harness, input: ArtifactPublicationInput, context: Context): Promise<ArtifactMetadata> {
    const key = this.receipt(input);
    const conversationId = input.agentId as ConversationId;
    if (!await harness.conversation(conversationId, context)) throw notFound("Artifact agent not found");
    const prior = await harness.snapshot(Artifacts, conversationId, context);
    const existing = prior?.receipts[key];
    if (existing && prior?.items[existing]) return prior.items[existing];
    if ((input.path === undefined) === (input.bytes === undefined)) throw invalid("Provide exactly one artifact path or bytes");
    if (typeof input.cwd !== "string" || !isAbsolute(input.cwd)) throw invalid("Artifact cwd must be absolute");
    if (input.path !== undefined && typeof input.path !== "string") throw invalid("Artifact path must be a string");
    if (input.name !== undefined && typeof input.name !== "string") throw invalid("Artifact name must be a string");
    if (input.bytes !== undefined && !(input.bytes instanceof Uint8Array)) throw invalid("Artifact bytes must be Uint8Array");
    if (input.caption !== undefined && (typeof input.caption !== "string" || input.caption.length > 16_000)) throw invalid("Artifact caption is too long");
    const prepared = await this.serial(() => this.prepare(input, key, context.abortSignal));
    return harness.commit(async (tx) => {
      const doc = await tx.doc(Artifacts, conversationId);
      const replay = doc.receipts[key];
      if (replay && doc.items[replay]) return { ...doc.items[replay] };
      await tx.appendEntry(conversationId, {
        kind: "fleet.artifact",
        data: { version: 1, artifact: prepared, ...(input.caption ? { text: input.caption } : {}) },
      });
      // Document snapshots must be stamped after the publication entry so fork-asOf at
      // that entry includes the reference, while the preceding boundary excludes it.
      // The entry and references become observable in the same storage transaction.
      doc.items[prepared.id] = prepared;
      doc.receipts[key] = prepared.id;
      return prepared;
    }, context);
  }

  private async prepare(input: ArtifactPublicationInput, key: string, signal?: AbortSignal): Promise<ArtifactMetadata> {
    signal?.throwIfAborted();
    await this.initialize();
    const receiptPath = join(this.root, "receipts", `${key}.json`);
    try {
      const receipt = await open(receiptPath, constants.O_RDONLY | noFollow);
      try {
        if ((await receipt.stat()).size > 4096) throw invalid("Invalid artifact receipt");
        const value: unknown = JSON.parse(await receipt.readFile("utf8"));
        if (!isArtifactMetadata(value) || value.sessionId !== input.sessionId || value.agentId !== input.agentId) throw invalid("Invalid artifact receipt");
        const blob = await this.blob(value);
        await blob.close();
        return value;
      } finally { await receipt.close(); }
    } catch (error) { if (!isMissing(error)) throw error; }
    if (input.path !== undefined) this.denySource(input);
    const name = displayName(input.name ?? (input.path ? basename(input.path) : "artifact"));
    const id = randomBytes(16).toString("hex");
    const staged = join(this.root, "staging", `${id}.tmp`);
    const finalized = join(this.root, "blobs", id);
    let source: FileHandle | undefined;
    let output: FileHandle | undefined;
    try {
      source = input.path === undefined ? undefined : await sourceFile(input.cwd, input.path);
      const before = await source?.stat({ bigint: true });
      const expected = before ? Number(before.size) : input.bytes!.byteLength;
      if (expected > this.options.maxBytes) throw invalid("Artifact exceeds the publication byte limit");
      let used = 0;
      for (const file of await readdir(join(this.root, "blobs"))) {
        const stat = await lstat(join(this.root, "blobs", file));
        if (!stat.isFile()) throw invalid("Invalid private artifact storage");
        used += stat.size;
      }
      if (used + expected > this.options.maxSessionBytes) throw invalid("Session artifact quota exceeded");
      output = await open(staged, constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY | noFollow, 0o600);
      const hash = createHash("sha256");
      const header = Buffer.allocUnsafe(Math.min(HEADER_BYTES, expected));
      let headerLength = 0, size = 0, utf8 = true, secretTail = "";
      const decoder = new TextDecoder("utf-8", { fatal: true });
      const consume = async (chunk: Uint8Array) => {
        signal?.throwIfAborted();
        size += chunk.byteLength;
        if (size > this.options.maxBytes || used + size > this.options.maxSessionBytes) throw invalid("Artifact exceeds the storage byte limit");
        hash.update(chunk);
        const bounded = chunk.subarray(0, Math.min(chunk.byteLength, header.length - headerLength));
        header.set(bounded, headerLength); headerLength += bounded.byteLength;
        if (utf8) {
          try { decoder.decode(chunk, { stream: true }); }
          catch { utf8 = false; }
          if (chunk.includes(0)) utf8 = false;
        }
        const scan = secretTail + Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength).toString("latin1");
        if (secretContent.test(scan)) throw invalid("Artifact content resembles credentials or a private key");
        secretTail = scan.slice(-512);
        let offset = 0;
        while (offset < chunk.byteLength) {
          const written = await output!.write(chunk, offset, chunk.byteLength - offset);
          if (!written.bytesWritten) throw new Error("Artifact write made no progress");
          offset += written.bytesWritten;
        }
      };
      if (source) {
        const buffer = Buffer.allocUnsafe(64 * 1024);
        while (true) {
          const { bytesRead } = await source.read(buffer, 0, buffer.length, null);
          if (!bytesRead) break;
          await consume(buffer.subarray(0, bytesRead));
        }
      } else {
        // Bounded chunks even when a pack already owns generated bytes.
        for (let p = 0; p < input.bytes!.byteLength; p += 64 * 1024) await consume(Buffer.from(input.bytes!.subarray(p, p + 64 * 1024)));
      }
      if (utf8) { try { decoder.decode(); } catch { utf8 = false; } }
      if (source && before && (!sameFile(before, await source.stat({ bigint: true })) || size !== expected)) throw invalid("Artifact source changed while being copied");
      const detected = media(header.subarray(0, headerLength), utf8, this.options.maxImagePixels);
      const metadata: ArtifactMetadata = {
        version: 1, id, sessionId: input.sessionId, agentId: input.agentId, name,
        size, sha256: hash.digest("hex"), createdAt: Date.now(), ...detected,
      };
      await output.chmod(0o400);
      await output.sync();
      await output.close(); output = undefined;
      await rename(staged, finalized);
      await this.syncDirectory(join(this.root, "blobs"));
      const receipt = await open(`${receiptPath}.tmp`, constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY | noFollow, 0o600)
        .catch(async (error: unknown) => {
          if (!(error instanceof Error) || !("code" in error) || error.code !== "EEXIST") throw error;
          await unlink(`${receiptPath}.tmp`);
          return open(`${receiptPath}.tmp`, constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY | noFollow, 0o600);
        });
      try { await receipt.writeFile(JSON.stringify(metadata)); await receipt.sync(); }
      finally { await receipt.close(); }
      await rename(`${receiptPath}.tmp`, receiptPath);
      await this.syncDirectory(join(this.root, "receipts"));
      return metadata;
    } catch (error) {
      if (error instanceof Error && "code" in error && ["ENOENT", "ENOTDIR", "ELOOP", "EACCES"].includes(String(error.code)))
        throw invalid("Artifact source is unavailable or contains an unsafe path");
      throw error;
    } finally {
      await output?.close();
      await source?.close();
      await unlink(staged).catch((error: unknown) => { if (!isMissing(error)) throw error; });
    }
  }
  private async syncDirectory(path: string) {
    if (process.platform !== "linux") return; // Directory fsync is not portable.
    const directory = await openDirectory(path);
    try { await directory.sync(); } finally { await directory.close(); }
  }
  async metadata(harness: Harness, sessionId: string, agentId: number, id: string, context: Context): Promise<ArtifactMetadata> {
    if (!isArtifactId(id)) throw notFound("Artifact not found");
    const doc = await harness.snapshot(Artifacts, agentId as ConversationId, context);
    const artifact = doc?.items[id];
    if (!artifact || artifact.sessionId !== sessionId || !isArtifactMetadata(artifact)) throw notFound("Artifact not found in this agent context");
    return artifact;
  }
  /** Read only a context-authorized immutable snapshot, never a workspace path. */
  async readText(harness: Harness, sessionId: string, agentId: number, id: string, context: Context, offset = 0, maxBytes = 32768) {
    if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(maxBytes) || maxBytes < 4 || maxBytes > 65536)
      throw invalid("offset must be nonnegative and maxBytes must be between 4 and 65536");
    const artifact = await this.metadata(harness, sessionId, agentId, id, context);
    if (artifact.presentation !== "text") throw invalid("Artifact is not UTF-8 text; binary media extraction is not supported");
    if (offset > artifact.size) throw invalid("Offset exceeds artifact size");
    const end = Math.min(artifact.size, offset + maxBytes);
    const chunks: Buffer[] = [];
    if (offset < end) {
      for await (const chunk of await this.open(artifact, { start: offset, end: end - 1 })) chunks.push(Buffer.from(chunk));
    }
    let text: string;
    try {
      text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(Buffer.concat(chunks), { stream: end < artifact.size });
    } catch { throw invalid("Artifact is not valid UTF-8 at this offset; use nextOffset from the previous page"); }
    const next = offset + Buffer.byteLength(text, "utf8");
    return { artifact, offset, text, truncated: next < artifact.size, nextOffset: next < artifact.size ? next : null };
  }
  private async blob(metadata: ArtifactMetadata): Promise<FileHandle> {
    if (!isArtifactId(metadata.id)) throw notFound("Artifact not found");
    const directory = await openDirectory(join(this.root, "blobs"));
    try {
      const path = process.platform === "linux" ? `/proc/self/fd/${directory.fd}/${metadata.id}` : join(this.root, "blobs", metadata.id);
      const file = await open(path, constants.O_RDONLY | noFollow | constants.O_NONBLOCK);
      const stat = await file.stat();
      if (!stat.isFile() || stat.nlink !== 1 || stat.size !== metadata.size) {
        await file.close(); throw notFound("Artifact content is unavailable");
      }
      return file;
    } catch (error) {
      if (error instanceof Error && "code" in error && ["ENOENT", "ENOTDIR", "ELOOP", "EACCES"].includes(String(error.code)))
        throw notFound("Artifact content is unavailable");
      throw error;
    } finally { await directory.close(); }
  }
  /** Open only after metadata(context) succeeds; ranges are inclusive. Caller owns cancellation. */
  async open(metadata: ArtifactMetadata, range: { start?: number; end?: number } = {}): Promise<Readable> {
    if (this.state.downloads >= this.options.maxConcurrentDownloads) throw new ApiFault("busy", "Too many artifact downloads");
    this.state.downloads++;
    try {
      const file = await this.blob(metadata);
      const stream = file.createReadStream({ ...range, autoClose: true, highWaterMark: 64 * 1024 });
      stream.once("close", () => { this.state.downloads--; });
      return stream;
    } catch (error) { this.state.downloads--; throw error; }
  }
}

export function publishArtifact(harness: Harness, input: ArtifactPublicationInput & { store: ArtifactStore }, context: Context): Promise<ArtifactMetadata> {
  return input.store.publish(harness, input, context);
}
