import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import { join, resolve, sep } from "node:path";
import { inflateRawSync } from "node:zlib";
import { pathToFileURL } from "node:url";
import { Router, type Request, type Response, type NextFunction } from "express";
import { ApiFault, invalid, notFound } from "./errors.js";
import type { FleetPackManifest } from "../../fleet-sdk/src/packs.js";

import type { PackComponent } from "../../fleet-sdk/src/packs.js";
import { ADDON_INFO } from "./addons.js";
import { JOB_DEFS } from "./jobs.js";

const component = (id: string, title: string, description: string): PackComponent => ({ id, title, description });

export const PLAYGROUND_INFO = component(
  "playground",
  "Workspace automation",
  "Adds App State, durable job, history, and agent orchestration tools to the selected agent.",
);

export const PACKS: FleetPackManifest[] = [
  {
    id: "fleet-workspace",
    version: "1.0.0",
    title: "Fleet Workspace",
    description: "Shared workspace state, durable job workflows, history search, and agent orchestration.",
    activation: "agent",
    installed: true,
    components: {
      extensions: [PLAYGROUND_INFO],
      tools: [
        component("read_state", "Read App State", "Read shared device state."),
        component("update_state", "Update App State", "Create, update, delete, or increment shared state."),
        component("list_durable_jobs", "List durable jobs", "Inspect installed job definitions and recent runs."),
        component("run_durable_job", "Run durable job", "Start a checkpointed workflow."),
        component("check_durable_job", "Check durable job", "Inspect phases, progress, and results."),
        component("search_history", "Search history", "Search stored agent history."),
        component("ping_on_call_engineer", "Ping on-call engineer", "Send a simulated escalation notification."),
        component("subagent", "Start subagent", "Run a delegated agent task."),
        component("start_session", "Start session", "Create a separate workspace session."),
        component("handoff", "Handoff context", "Start a fresh context with a handoff note."),
      ],
      jobs: JOB_DEFS.map((job) => ({
        id: job.id,
        title: job.title,
        description: job.summary,
        version: job.version,
        phases: job.phases,
        inputs: job.inputs,
        approval: job.approval,
      })),
      ui: [
        component("shared-state", "Shared App State", "Inspect and edit JSON state shared across sessions on this core."),
        component("durable-jobs", "Durable Jobs", "Start jobs, inspect checkpoints, and handle approvals."),
      ],
      triggers: [],
    },
  },
  {
    id: "fleet-agent-safety",
    version: "1.0.0",
    title: "Fleet Agent Safety",
    description: "Optional prompt guidance and Jev review before shell commands run.",
    activation: "agent",
    installed: true,
    components: {
      extensions: ADDON_INFO.map((info) => component(info.name, info.title, info.description)),
      tools: [],
      jobs: [],
      ui: [],
      triggers: [],
    },
  },
];

export const packById = (id: string) => PACKS.find((pack) => pack.id === id);
const MAX_ARCHIVE = 64 * 1024 * 1024;
const MAX_UNPACKED = 128 * 1024 * 1024;

function unzip(buffer: Buffer) {
  if (buffer.length > MAX_ARCHIVE) throw invalid("Pack archive exceeds 64 MiB");
  let eocd = -1;
  for (let i = Math.max(0, buffer.length - 65_557); i <= buffer.length - 22; i++)
    if (buffer.readUInt32LE(i) === 0x06054b50) eocd = i;
  if (eocd < 0) throw invalid("Invalid ZIP: end record not found");
  const count = buffer.readUInt16LE(eocd + 10);
  const centralSize = buffer.readUInt32LE(eocd + 12);
  let offset = buffer.readUInt32LE(eocd + 16);
  if (count > 4096 || offset + centralSize > eocd) throw invalid("Invalid or oversized ZIP directory");
  const entries = new Map<string, Buffer>();
  let total = 0;
  for (let n = 0; n < count; n++) {
    if (buffer.readUInt32LE(offset) !== 0x02014b50) throw invalid("Invalid ZIP directory entry");
    const flags = buffer.readUInt16LE(offset + 8), method = buffer.readUInt16LE(offset + 10);
    const compressed = buffer.readUInt32LE(offset + 20), size = buffer.readUInt32LE(offset + 24);
    const nameLen = buffer.readUInt16LE(offset + 28), extraLen = buffer.readUInt16LE(offset + 30), commentLen = buffer.readUInt16LE(offset + 32);
    const local = buffer.readUInt32LE(offset + 42);
    const name = buffer.subarray(offset + 46, offset + 46 + nameLen).toString("utf8").replaceAll("\\", "/");
    offset += 46 + nameLen + extraLen + commentLen;
    if ((flags & 1) || (method !== 0 && method !== 8)) throw invalid("Encrypted or unsupported ZIP entry");
    if (!name || name.startsWith("/") || /^[a-zA-Z]:/.test(name) || name.split("/").some((part) => part === ".." || part === ".")) throw invalid("Unsafe ZIP path");
    if (entries.has(name)) throw invalid(`Duplicate ZIP entry: ${name}`);
    total += size;
    if (total > MAX_UNPACKED) throw invalid("Unpacked pack exceeds 128 MiB");
    if (buffer.readUInt32LE(local) !== 0x04034b50) throw invalid("Invalid ZIP local entry");
    const dataStart = local + 30 + buffer.readUInt16LE(local + 26) + buffer.readUInt16LE(local + 28);
    const data = buffer.subarray(dataStart, dataStart + compressed);
    if (data.length !== compressed) throw invalid("Truncated ZIP entry");
    let unpacked: Buffer;
    try { unpacked = method === 0 ? Buffer.from(data) : inflateRawSync(data, { maxOutputLength: MAX_UNPACKED }); }
    catch { throw invalid(`Invalid compressed ZIP entry: ${name}`); }
    if (unpacked.length !== size) throw invalid(`Invalid ZIP entry size: ${name}`);
    if (!name.endsWith("/")) entries.set(name, unpacked);
  }
  return entries;
}

type Installed = { manifest: FleetPackManifest; dir: string; active: boolean; cleanup?: () => unknown | Promise<unknown>; router?: Router };

const PACK_ID = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const record = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

function validManifest(value: unknown): value is FleetPackManifest {
  if (!record(value)) return false;
  const manifest = value;
  const components = manifest.components;
  const runtime = manifest.runtime;
  const requires = manifest.requires;
  if (!record(components) || (runtime !== undefined && !record(runtime))) return false;
  if (requires !== undefined &&
    (!Array.isArray(requires) ||
      !requires.every((id) => typeof id === "string" && PACK_ID.test(id) && id !== manifest.id) ||
      new Set(requires).size !== requires.length)) return false;
  return typeof manifest.id === "string" && PACK_ID.test(manifest.id) &&
    typeof manifest.version === "string" && typeof manifest.title === "string" &&
    typeof manifest.description === "string" &&
    (manifest.activation === "core" || manifest.activation === "agent") &&
    ["extensions", "tools", "jobs", "ui", "triggers"].every((key) => Array.isArray(components[key])) &&
    (runtime === undefined ||
      ((!runtime.backendEntry || runtime.backendEntry === "backend/index.mjs") &&
        (!runtime.uiEntry || runtime.uiEntry === "ui/index.js")));
}

export class PackRegistry {
  private installed = new Map<string, Installed>();
  /** Explicit user activations. Dependencies are active through their dependent, not persisted as roots. */
  private activeIds = new Set<string>();
  private operation = Promise.resolve();
  constructor(private readonly root: string, private readonly dataDir: string, private readonly store: unknown) {}
  private serialize<T>(work: () => Promise<T>): Promise<T> {
    const result = this.operation.then(work, work);
    this.operation = result.then(() => undefined, () => undefined);
    return result;
  }
  async open() {
    await mkdir(this.root, { recursive: true, mode: 0o700 });
    try {
      const saved: unknown = JSON.parse(await readFile(join(this.root, "active.json"), "utf8"));
      if (Array.isArray(saved) && saved.every((id) => typeof id === "string" && PACK_ID.test(id)))
        this.activeIds = new Set(saved);
    } catch {}
    for (const dirent of await readdir(this.root, { withFileTypes: true })) {
      if (!dirent.isDirectory()) continue;
      try {
        const dir = join(this.root, dirent.name);
        const manifest: unknown = JSON.parse(await readFile(join(dir, "fleet-pack.json"), "utf8"));
        if (!validManifest(manifest) || manifest.id !== dirent.name) continue;
        this.installed.set(manifest.id, { manifest, dir, active: false });
      } catch {}
    }
  }
  async restore() {
    const invalidRoots: string[] = [];
    for (const id of [...this.activeIds]) {
      try {
        await this.activate(id);
      } catch (error) {
        invalidRoots.push(id);
        console.error(`[Fleet pack restore] ${id}:`, error);
      }
    }
    if (invalidRoots.length) {
      const next = new Set(this.activeIds);
      for (const id of invalidRoots) next.delete(id);
      await this.persistActive(next);
      this.activeIds = next;
    }
  }
  private async persistActive(ids: Set<string>) {
    const temp = join(this.root, `active-${randomUUID()}.tmp`);
    await writeFile(temp, JSON.stringify([...ids]), { mode: 0o600 });
    await rename(temp, join(this.root, "active.json"));
  }
  list() {
    return [...this.installed.values()].map(({ manifest, active }) => ({ ...manifest, installed: true as const, active, builtIn: false }));
  }
  isActive(id: string) {
    return this.installed.get(id)?.active ?? false;
  }
  private activationOrder(roots: Iterable<string>) {
    const order: Installed[] = [];
    const visited = new Set<string>();
    const visiting = new Set<string>();
    const visit = (id: string) => {
      const item = this.installed.get(id);
      if (!item) throw notFound(`Required pack ${id} is not installed`);
      if (item.manifest.activation !== "core")
        throw invalid(`Pack ${id} is agent-scoped and cannot be activated as a core pack`);
      if (visiting.has(id)) throw invalid(`Pack dependency cycle includes ${id}`);
      if (visited.has(id)) return;
      visiting.add(id);
      for (const dependency of item.manifest.requires ?? []) visit(dependency);
      visiting.delete(id);
      visited.add(id);
      order.push(item);
    };
    for (const id of roots) visit(id);
    return order;
  }
  install(archive: Buffer) {
    return this.serialize(() => this.installNow(archive));
  }
  private async installNow(archive: Buffer) {
    const files = unzip(archive);
    const raw = files.get("fleet-pack.json");
    if (!raw) throw invalid("Pack ZIP must contain root fleet-pack.json");
    let manifest: unknown;
    try { manifest = JSON.parse(raw.toString("utf8")); } catch { throw invalid("Pack manifest is not valid JSON"); }
    if (!validManifest(manifest)) throw invalid("Invalid pack manifest or unsupported runtime entry");
    if (manifest.activation !== "core")
      throw invalid("ZIP-installed packs must be core-scoped; agent-scoped packs are built-in extension bundles");
    if (packById(manifest.id) || this.installed.has(manifest.id)) throw invalid(`Pack ${manifest.id} is already installed or built in`);
    if (manifest.runtime?.backendEntry && !files.has(manifest.runtime.backendEntry)) throw invalid("Backend entry is missing");
    if (manifest.runtime?.uiEntry && !files.has(manifest.runtime.uiEntry)) throw invalid("UI entry is missing");
    const dir = join(this.root, manifest.id);
    const temp = `${dir}.${createHash("sha256").update(archive).digest("hex").slice(0, 12)}.tmp`;
    await rm(temp, { recursive: true, force: true });
    await mkdir(temp, { recursive: true, mode: 0o700 });
    try {
      for (const [name, data] of files) {
        const target = resolve(temp, name);
        if (!target.startsWith(`${resolve(temp)}${sep}`)) throw invalid("Unsafe extracted path");
        await mkdir(join(target, ".."), { recursive: true, mode: 0o700 });
        await writeFile(target, data, { mode: 0o600, flag: "wx" });
      }
      await rename(temp, dir);
      this.installed.set(manifest.id, { manifest, dir, active: false });
    } catch (error) {
      await rm(temp, { recursive: true, force: true });
      throw error;
    }
    return { ...manifest, active: false, builtIn: false };
  }
  private async start(item: Installed) {
    const router = Router();
    let cleanup: Installed["cleanup"];
    try {
      if (item.manifest.runtime?.backendEntry) {
        const url = pathToFileURL(join(item.dir, item.manifest.runtime.backendEntry)).href + `?v=${Date.now()}`;
        const mod = await import(url) as { register?: (host: { router: Router; packId: string; packDir: string; dataDir: string; store: unknown }) => void | (() => unknown) | Promise<void | (() => unknown)> };
        if (typeof mod.register !== "function") throw invalid("Backend pack must export register(host)");
        const registered = await mod.register({ router, packId: item.manifest.id, packDir: item.dir, dataDir: this.dataDir, store: this.store });
        if (typeof registered === "function") cleanup = registered;
      }
      item.cleanup = cleanup;
      item.router = router;
      item.active = true;
    } catch (error) {
      try { await cleanup?.(); } catch {}
      throw invalid(`Could not activate pack ${item.manifest.id}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  private async stop(item: Installed) {
    await item.cleanup?.();
    item.cleanup = undefined;
    item.router = undefined;
    item.active = false;
  }
  activate(id: string) {
    return this.serialize(() => this.activateNow(id));
  }
  private async activateNow(id: string) {
    const order = this.activationOrder([id]);
    const started: Installed[] = [];
    try {
      for (const item of order) {
        if (item.active) continue;
        await this.start(item);
        started.push(item);
      }
      const next = new Set(this.activeIds);
      next.add(id);
      await this.persistActive(next);
      this.activeIds = next;
    } catch (error) {
      for (const item of started.reverse()) {
        try { await this.stop(item); } catch (cleanupError) {
          console.error(`[Fleet pack rollback] ${item.manifest.id}:`, cleanupError);
        }
      }
      throw error;
    }
  }
  deactivate(id: string) {
    return this.serialize(() => this.deactivateNow(id));
  }
  private async deactivateNow(id: string) {
    if (!this.installed.has(id)) throw notFound(`Installed pack ${id} not found`);
    const nextRoots = new Set(this.activeIds);
    nextRoots.delete(id);
    const nextOrder = this.activationOrder(nextRoots);
    const required = nextOrder.find((item) => item.manifest.id === id);
    if (required) {
      const dependents = [...nextRoots].filter((root) =>
        root !== id && this.activationOrder([root]).some((item) => item.manifest.id === id));
      throw new ApiFault("conflict", `Cannot deactivate ${id}; required by active pack${dependents.length === 1 ? "" : "s"} ${dependents.join(", ")}`);
    }
    const needed = new Set(nextOrder.map((item) => item.manifest.id));
    const currentOrder = this.activationOrder(this.activeIds);
    const stopped: Installed[] = [];
    try {
      for (const item of currentOrder.reverse()) {
        if (item.active && !needed.has(item.manifest.id)) {
          await this.stop(item);
          stopped.push(item);
        }
      }
      await this.persistActive(nextRoots);
      this.activeIds = nextRoots;
    } catch (error) {
      for (const item of stopped.reverse()) {
        try { await this.start(item); } catch (rollbackError) {
          console.error(`[Fleet pack rollback] ${item.manifest.id}:`, rollbackError);
        }
      }
      throw error;
    }
  }
  async close() {
    await this.operation;
    const items = [...this.installed.values()];
    const results = await Promise.allSettled(items.map(async (item) => {
      await item.cleanup?.();
      item.cleanup = undefined;
      item.router = undefined;
      item.active = false;
    }));
    for (const result of results)
      if (result.status === "rejected") console.error("[fleet pack cleanup]", result.reason);
  }
  dispatch(req: Request, res: Response, next: NextFunction) {
    const routers = [...this.installed.values()].filter((pack) => pack.active && pack.router).map((pack) => pack.router!);
    const run = (index: number): void => {
      const router = routers[index];
      if (!router) return next();
      router(req, res, (error?: unknown) => error ? next(error) : run(index + 1));
    };
    run(0);
  }
  uninstall(id: string) {
    return this.serialize(async () => {
      const item = this.installed.get(id);
      if (!item) throw notFound(`Installed pack ${id} not found`);
      if (item.active || this.activeIds.has(id)) await this.deactivateNow(id);
      await rm(item.dir, { recursive: true, force: true });
      this.installed.delete(id);
    });
  }
  async asset(id: string, name: string) {
    const item = this.installed.get(id);
    if (!item) throw notFound(`Pack ${id} not found`);
    if (!item.active) throw notFound(`Pack ${id} is not active`);
    const path = name.split("/").filter(Boolean);
    if (!name || path.some((x) => x === "." || x === ".." || x.includes("\\"))) throw notFound("Asset not found");
    try { return await readFile(resolve(item.dir, ...path)); } catch { throw notFound("Asset not found"); }
  }
}
