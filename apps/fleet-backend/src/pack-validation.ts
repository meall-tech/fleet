import { createHash } from "node:crypto";
import { inflateRawSync } from "node:zlib";
import { satisfies, valid, validRange } from "semver";
import type { FleetPackManifest } from "../../fleet-sdk/src/packs.js";
import type { PackValidation } from "../../fleet-sdk/src/pack-workflow.js";

export interface PackCompatibilityVersions { sdk: 1; fleetApi: 1; piDurable: string }
export const MAX_PACK_ARCHIVE = 64 * 1024 * 1024;
const MAX_UNPACKED = 128 * 1024 * 1024;
const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
function fail(message: string): never { throw new Error(message); }
const id = (value: unknown): value is string => typeof value === "string" && /^[a-z0-9][a-z0-9._-]{0,63}$/.test(value);
export const isPrivatePackPath = (name: string): boolean => name.split("/").some(p => /^(?:\.env(?:\..*)?|\.git|\.git-credentials|\.ssh|\.aws|\.gnupg|\.npmrc|\.netrc|\.pypirc|\.kube|\.docker|node_modules|backend\.env|credentials?(?:\.(?:json|sqlite|db))?|auth\.(?:json|sqlite|db)|id_(?:rsa|ed25519|ecdsa|dsa)(?:\.pub)?|.*\.(?:pem|key|p12|pfx))$/i.test(p));
const safeName = (name: string) => !!name && !/[\\\x00-\x1f\x7f]/.test(name) && !name.startsWith("/") && !/^[A-Za-z]:/.test(name) && !name.replace(/\/$/, "").split("/").some(p => !p || p === "." || p === "..");

export function crc32(bytes: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let n = 0; n < 8; n++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/** Strict bounded ZIP reader. Pure: no extraction, imports, filesystem or workflow dependencies. */
export function readPackArchive(bytes: Buffer): Map<string, Buffer> {
  if (bytes.length > MAX_PACK_ARCHIVE) fail("Pack archive exceeds 64 MiB");
  let end = -1;
  for (let n = Math.max(0, bytes.length - 65557); n <= bytes.length - 22; n++)
    if (bytes.readUInt32LE(n) === 0x06054b50 && n + 22 + bytes.readUInt16LE(n + 20) === bytes.length) end = n;
  if (end < 0) fail("Invalid ZIP end record");
  if (bytes.readUInt16LE(end + 4) || bytes.readUInt16LE(end + 6)) fail("Split ZIP archives are unsupported");
  const count = bytes.readUInt16LE(end + 10), central = bytes.readUInt32LE(end + 16);
  let offset = central, total = 0;
  if (!count || count > 4096 || count !== bytes.readUInt16LE(end + 8) || central + bytes.readUInt32LE(end + 12) !== end) fail("Invalid ZIP directory");
  const files = new Map<string, Buffer>(), names = new Set<string>();
  const spans: Array<[number, number]> = [];
  for (let n = 0; n < count; n++) {
    const entry = offset;
    if (entry + 46 > end || bytes.readUInt32LE(entry) !== 0x02014b50) fail("Invalid ZIP entry");
    const flags = bytes.readUInt16LE(entry + 8), method = bytes.readUInt16LE(entry + 10);
    const compressed = bytes.readUInt32LE(entry + 20), size = bytes.readUInt32LE(entry + 24);
    const nl = bytes.readUInt16LE(entry + 28), el = bytes.readUInt16LE(entry + 30), cl = bytes.readUInt16LE(entry + 32);
    const local = bytes.readUInt32LE(entry + 42), mode = bytes.readUInt32LE(entry + 38) >>> 16;
    offset += 46 + nl + el + cl;
    if (offset > end || bytes.readUInt16LE(entry + 34)) fail("Truncated or split ZIP directory");
    const rawName = bytes.subarray(entry + 46, entry + 46 + nl);
    const name = rawName.toString("utf8");
    if (!Buffer.from(name).equals(rawName) || !safeName(name) || isPrivatePackPath(name)) fail(`Unsafe or private archive path: ${name}`);
    const directory = name.endsWith("/"), canonical = name.replace(/\/$/, "");
    if (names.has(canonical)) fail(`Duplicate ZIP entry: ${name}`);
    names.add(canonical);
    if ((mode & 0xf000) && (mode & 0xf000) !== (directory ? 0x4000 : 0x8000)) fail("Archive links and special files are prohibited");
    if ((flags & ~0x0808) || ![0, 8].includes(method)) fail("Encrypted or unsupported ZIP entry");
    total += size;
    if (total > MAX_UNPACKED || local + 30 > central || bytes.readUInt32LE(local) !== 0x04034b50) fail("Invalid or oversized ZIP data");
    if (bytes.readUInt16LE(local + 6) !== flags || bytes.readUInt16LE(local + 8) !== method) fail("Mismatched ZIP entry flags");
    const localNameLength = bytes.readUInt16LE(local + 26);
    const start = local + 30 + localNameLength + bytes.readUInt16LE(local + 28), finish = start + compressed;
    if (!bytes.subarray(local + 30, local + 30 + localNameLength).equals(rawName) || finish > central) fail("Mismatched ZIP entry");
    if (!(flags & 8) && (bytes.readUInt32LE(local + 14) !== bytes.readUInt32LE(entry + 16) || bytes.readUInt32LE(local + 18) !== compressed || bytes.readUInt32LE(local + 22) !== size)) fail("Mismatched local ZIP metadata");
    let spanEnd = finish;
    if (flags & 8) {
      const descriptor = finish + (finish + 4 <= central && bytes.readUInt32LE(finish) === 0x08074b50 ? 4 : 0);
      spanEnd = descriptor + 12;
      if (spanEnd > central || bytes.readUInt32LE(descriptor) !== bytes.readUInt32LE(entry + 16) || bytes.readUInt32LE(descriptor + 4) !== compressed || bytes.readUInt32LE(descriptor + 8) !== size) fail("Invalid ZIP data descriptor");
    }
    spans.push([local, spanEnd]);
    const source = bytes.subarray(start, finish);
    const data = method === 0 ? source : inflateRawSync(source, { maxOutputLength: Math.min(MAX_UNPACKED, size + 1) });
    if (data.length !== size || crc32(data) !== bytes.readUInt32LE(entry + 16)) fail(`Invalid ZIP checksum or size: ${name}`);
    if (directory) { if (size) fail("ZIP directory has content"); }
    else files.set(name, data);
  }
  spans.sort((a, b) => a[0] - b[0]);
  if (offset !== end || spans[0]?.[0] !== 0 || spans.some((span, n) => span[1] !== (spans[n + 1]?.[0] ?? central))) fail("Overlapping or unindexed ZIP data");
  for (const name of files.keys()) {
    const parts = name.split("/");
    for (let n = 1; n < parts.length; n++) if (files.has(parts.slice(0, n).join("/"))) fail("Archive file/directory collision");
  }
  return files;
}

/** Installed legacy archives remain visible; these diagnostics gate execution, never directory listing. */
export function manifestDiagnostics(manifest: FleetPackManifest, versions: PackCompatibilityVersions): string[] {
  if (!manifest.runtime?.backendEntry && !manifest.runtime?.uiEntry && manifest.compatibility === undefined) return [];
  const errors: string[] = [], compatibility = manifest.compatibility;
  if (manifest.schemaVersion !== 1 || !record(compatibility)) return ["Executable pack requires schemaVersion 1 and compatibility"];
  if (compatibility.sdk !== versions.sdk) errors.push(`Unsupported pack SDK: expected ${versions.sdk}`);
  const api = compatibility.fleetApi;
  if (!record(api) || !Number.isInteger(api.min) || !Number.isInteger(api.max) || (api.min as number) < 1 || (api.max as number) < (api.min as number) || (api.min as number) > versions.fleetApi || (api.max as number) < versions.fleetApi) errors.push(`Fleet API ${versions.fleetApi} is outside the supported range`);
  if (typeof compatibility.piDurable !== "string" || !validRange(compatibility.piDurable) || !satisfies(versions.piDurable, compatibility.piDurable)) errors.push(`pi-durable ${versions.piDurable} is outside the supported range`);
  if (compatibility.packVersions !== undefined && (!record(compatibility.packVersions) || !Object.entries(compatibility.packVersions).every(([dependency, range]) => manifest.requires?.includes(dependency) && typeof range === "string" && !!validRange(range)))) errors.push("Invalid dependency version constraints");
  return errors;
}

export function validatePackManifest(value: unknown, versions: PackCompatibilityVersions): FleetPackManifest {
  if (!record(value) || !id(value.id) || typeof value.version !== "string" || !valid(value.version) || typeof value.title !== "string" || !value.title || typeof value.description !== "string" || (value.activation !== "core" && value.activation !== "agent") || !record(value.components)) fail("Invalid pack manifest; executable ZIP packs must be core- or agent-scoped with a semver version");
  const m = value as Record<string, unknown> & { components: Record<string, unknown> };
  for (const key of ["extensions", "tools", "jobs", "ui", "triggers"]) {
    const members = m.components[key];
    if (!Array.isArray(members) || !members.every(c => record(c) && typeof c.id === "string" && !!c.id && typeof c.title === "string" && typeof c.description === "string") || new Set(members.map(c => c.id)).size !== members.length) fail(`Invalid or duplicate components.${key}`);
    if (key === "jobs" && !members.every(c => Number.isInteger(c.version) && c.version > 0 && Array.isArray(c.phases) && Array.isArray(c.inputs) && typeof c.approval === "boolean")) fail("Invalid job component definition");
  }
  if (m.requires !== undefined && (!Array.isArray(m.requires) || !m.requires.every(dep => id(dep) && dep !== m.id) || new Set(m.requires).size !== m.requires.length)) fail("Invalid pack dependencies");
  if (m.schemaVersion !== 1 || !record(m.compatibility)) fail("New pack archives require schemaVersion 1 and compatibility");
  const diagnostics = manifestDiagnostics(m as unknown as FleetPackManifest, versions);
  if (diagnostics.length) fail(diagnostics.join("; "));
  if (m.access !== undefined && (!Array.isArray(m.access) || !m.access.every(a => record(a) && ["network", "filesystem", "credentials", "process", "browser"].includes(String(a.kind)) && typeof a.description === "string" && (a.targets === undefined || (Array.isArray(a.targets) && a.targets.every(t => typeof t === "string")))))) fail("Invalid declared pack access");
  if (m.runtime !== undefined && (!record(m.runtime) || Object.entries(m.runtime).some(([key, entry]) => !["backendEntry", "uiEntry"].includes(key) || entry !== (key === "backendEntry" ? "backend/index.mjs" : "ui/index.js")))) fail("Invalid runtime entry declaration");
  return m as unknown as FleetPackManifest;
}

/** Validate the decoded payload once; shared with registry install and static reports. */
export function validatePackFiles(files: ReadonlyMap<string, Buffer>, versions: PackCompatibilityVersions): FleetPackManifest {
  const raw = files.get("fleet-pack.json");
  if (!raw) fail("Root fleet-pack.json is required");
  const manifest = validatePackManifest(JSON.parse(raw.toString("utf8")), versions);
  for (const entry of Object.values(manifest.runtime ?? {})) if (entry && !files.has(entry)) fail(`Missing runtime entry: ${entry}`);
  for (const name of files.keys()) if (name !== "fleet-pack.json" && !["backend/", "ui/", "assets/"].some(root => name.startsWith(root))) fail(`Unrelated archive member: ${name}`);
  return manifest;
}

export function inspectPack(bytes: Buffer, versions: PackCompatibilityVersions): PackValidation {
  const report: PackValidation = { version: 1, sha256: createHash("sha256").update(bytes).digest("hex"), size: bytes.length, checkedAt: new Date().toISOString(), static: { status: "passed", errors: [], warnings: [] }, runtime: { status: "not-run", reason: "Runtime validation was not requested" } };
  try {
    report.manifest = validatePackFiles(readPackArchive(bytes), versions);
    report.static.warnings.push("Static checks cannot prove absence of embedded secrets or malicious behavior. Review bundled code and declared access.");
  } catch (error) { report.static.status = "failed"; report.static.errors.push(error instanceof Error ? error.message : String(error)); }
  return report;
}

/** Deterministic, uncompressed ZIP for deliberate build outputs; no filesystem traversal. */
export function createPackArchive(files: ReadonlyMap<string, Buffer>): Buffer {
  if (files.size > 4096) fail("Too many archive files");
  const local: Buffer[] = [], central: Buffer[] = [];
  let offset = 0;
  for (const [name, data] of [...files].sort(([a], [b]) => a.localeCompare(b))) {
    if (!safeName(name) || name.endsWith("/") || isPrivatePackPath(name)) fail(`Unsafe build output: ${name}`);
    const filename = Buffer.from(name), checksum = crc32(data), header = Buffer.alloc(30), directory = Buffer.alloc(46);
    header.writeUInt32LE(0x04034b50); header.writeUInt16LE(20, 4); header.writeUInt16LE(0x800, 6); header.writeUInt16LE(33, 12);
    header.writeUInt32LE(checksum, 14); header.writeUInt32LE(data.length, 18); header.writeUInt32LE(data.length, 22); header.writeUInt16LE(filename.length, 26);
    directory.writeUInt32LE(0x02014b50); directory.writeUInt16LE(0x0314, 4); directory.writeUInt16LE(20, 6); directory.writeUInt16LE(0x800, 8); directory.writeUInt16LE(33, 14);
    directory.writeUInt32LE(checksum, 16); directory.writeUInt32LE(data.length, 20); directory.writeUInt32LE(data.length, 24); directory.writeUInt16LE(filename.length, 28); directory.writeUInt32LE((0x81a4 << 16) >>> 0, 38); directory.writeUInt32LE(offset, 42);
    local.push(header, filename, data); central.push(directory, filename); offset += header.length + filename.length + data.length;
    if (offset > MAX_PACK_ARCHIVE) fail("Pack archive exceeds 64 MiB");
  }
  const centralSize = central.reduce((sum, bytes) => sum + bytes.length, 0), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50); end.writeUInt16LE(files.size, 8); end.writeUInt16LE(files.size, 10); end.writeUInt32LE(centralSize, 12); end.writeUInt32LE(offset, 16);
  if (offset + centralSize + end.length > MAX_PACK_ARCHIVE) fail("Pack archive exceeds 64 MiB");
  return Buffer.concat([...local, ...central, end]);
}
