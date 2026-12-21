import { createHash, randomUUID } from "node:crypto";
import { mkdir, open, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import { join, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { Router, type Request, type Response, type NextFunction } from "express";
import { ApiFault, invalid, notFound } from "./errors.js";
import type { FleetPackManifest } from "../../fleet-sdk/src/packs.js";
import { readPackUpgradeDrainTimeoutMs as readDrainTimeout } from "../../fleet-sdk/src/packs.js";
import type { PackHost, PackRuntime, FleetPackModule } from "../../fleet-sdk/src/node/pack-host.js";
import type { Store } from "./store.js";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/chord/context";
import { gt, lt, satisfies, valid, validRange } from "semver";
import { manifestDiagnostics, readPackArchive, validatePackFiles } from "./pack-validation.js";

/** The installed pi-durable version, so pack compatibility checks read the real dependency (#123).
 *  #175: resolved via the shared helper so it also works inside the compiled single binary. */
import { PI_DURABLE_VERSION } from "./pi-durable-version.js";

type Installed = {
  manifest: FleetPackManifest; dir: string; active: boolean;
  lifecycle: "active" | "draining" | "inactive";
  runtime?: PackRuntime; router?: Router; recoveryRouter?: Router;
  archiveSha256?: string; diagnostics: string[];
};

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

const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export class PackRegistry {
  private installed = new Map<string, Installed>();
  private activeIds = new Set<string>();
  private drainingIds = new Set<string>();
  private loadedOrder: string[] = [];
  private quarantinedIds = new Set<string>();
  private recoveryFailures = new Map<string, string>();
  private stoppedRouters = new Set<string>();
  /** Packs whose hot runtime refresh deferred because live pack work was in flight (#191). */
  private pendingRefresh = new Map<string, boolean>();
  private refreshRetryTimer?: NodeJS.Timeout;
  private operation = Promise.resolve();
  revision = 0;
  private changed() { ++this.revision; this.store.notify(); }
  constructor(private readonly root: string, private readonly dataDir: string, private readonly store: Store,
    /** Test hook and operator override for the upgrade drain window. */
    private readonly drainTimeoutMs = readDrainTimeout()) {
    // Live work settling re-runs deferred hot refreshes without a core restart (#191).
    this.store.subscribe(() => this.scheduleDeferredRefresh());
  }
  private scheduleDeferredRefresh() {
    if (!this.pendingRefresh.size || this.refreshRetryTimer) return;
    const timer = setTimeout(() => {
      this.refreshRetryTimer = undefined;
      void this.retryDeferredRefreshes();
    }, 250);
    timer.unref?.();
    this.refreshRetryTimer = timer;
  }
  private async retryDeferredRefreshes() {
    for (const id of [...this.pendingRefresh.keys()]) {
      try { await this.serialize(async () => { await this.retryDeferredRefresh(id); }); }
      catch (error) { console.error(`[pack upgrade] ${id}: deferred runtime refresh retry failed: ${String(error)}`); }
    }
  }
  private serialize<T>(work: () => Promise<T>): Promise<T> {
    const result = this.operation.then(work, work);
    this.operation = result.then(() => undefined, () => undefined);
    return result;
  }
  private diagnostics(manifest: FleetPackManifest) {
    return manifestDiagnostics(manifest, { sdk: 1, fleetApi: 1, piDurable: PI_DURABLE_VERSION });
  }
  async open() {
    await mkdir(this.root, { recursive: true, mode: 0o700 });
    try {
      const saved: unknown = JSON.parse(await readFile(join(this.root, "active.json"), "utf8"));
      if (Array.isArray(saved)) this.activeIds = new Set(saved.filter((id) => typeof id === "string" && PACK_ID.test(id)));
    } catch {}
    try {
      const saved: unknown = JSON.parse(await readFile(join(this.root, "draining.json"), "utf8"));
      if (Array.isArray(saved)) this.drainingIds = new Set(saved.filter((id) => typeof id === "string" && PACK_ID.test(id)));
    } catch {}
    try {
      const saved: unknown = JSON.parse(await readFile(join(this.root, "quarantined.json"), "utf8"));
      if (Array.isArray(saved)) this.quarantinedIds = new Set(saved.filter((id) => typeof id === "string" && PACK_ID.test(id)));
    } catch {}
    await this.recoverReplacementTransactions();
    // A crash between the draining and active writes must not re-enable admission.
    for (const id of [...this.drainingIds, ...this.quarantinedIds]) this.activeIds.delete(id);
    for (const id of this.quarantinedIds) this.drainingIds.delete(id);
    for (const dirent of await readdir(this.root, { withFileTypes: true })) {
      if (!dirent.isDirectory()) continue;
      try {
        const dir = join(this.root, dirent.name);
        const manifest: unknown = JSON.parse(await readFile(join(dir, "fleet-pack.json"), "utf8"));
        if (!validManifest(manifest) || manifest.id !== dirent.name) continue;
        let archiveSha256: string | undefined;
        try {
          const metadata = JSON.parse(await readFile(join(dir, ".fleet-install.json"), "utf8")) as { archiveSha256?: unknown };
          if (typeof metadata.archiveSha256 === "string" && /^[a-f0-9]{64}$/.test(metadata.archiveSha256)) archiveSha256 = metadata.archiveSha256;
        } catch {}
        this.installed.set(manifest.id, { manifest, dir, active: false, lifecycle: "inactive", diagnostics: this.diagnostics(manifest), archiveSha256 });
      } catch {}
    }
  }
  /** Fail closed: a required recovery pack failure must never resume sessions without its definitions. */
  async restore() {
    this.recoveryFailures.clear();
    const ordered = new Map<string, Installed>();
    for (const id of new Set([...this.activeIds, ...this.drainingIds])) {
      try {
        for (const item of this.activationOrder([id])) ordered.set(item.manifest.id, item);
      } catch (error) {
        this.quarantinedIds.add(id);
        this.activeIds.delete(id); this.drainingIds.delete(id);
        this.recoveryFailures.set(id, error instanceof Error ? error.message : String(error));
      }
    }
    if (this.quarantinedIds.size) {
      // Persist the hold before removing old authorizations; either crash state fails closed.
      await this.persist("quarantined", this.quarantinedIds);
      await this.persist("active", this.activeIds);
      await this.persist("draining", this.drainingIds);
      return;
    }
    const active = new Set(this.activationOrder(this.activeIds).map((item) => item.manifest.id));
    for (const item of ordered.values()) {
      // One failing pack degrades only itself: later packs in the order still recover (#166).
      try { await this.start(item, !active.has(item.manifest.id)); }
      catch (error) {
        this.recoveryFailures.set(item.manifest.id, error instanceof Error ? error.message : String(error));
      }
    }
    // Agent-scope packs load outside core recovery: they are always available once installed.
    for (const item of this.installed.values()) {
      if (item.manifest.activation !== "agent" || item.runtime) continue;
      try { await this.loadAgentRuntime(item); }
      catch (error) { this.recoveryFailures.set(item.manifest.id, error instanceof Error ? error.message : String(error)); }
    }
  }
  /** Record an isolated pack failure for surfacing in the pack list; never holds recovery (#166). */
  noteFailure(id: string, message: string) {
    this.recoveryFailures.set(id, message);
    this.changed();
  }
  /** A failing pack holds global recovery only when an activated core pack's saved definitions require it (#166);
   *  otherwise its failure stays isolated to the pack itself. */
  private holdsRecovery(id: string): boolean {
    return [...this.activeIds, ...this.drainingIds].some((other) =>
      other !== id && this.installed.get(other)?.manifest.requires?.includes(id));
  }
  recoveryProblems(): string[] {
    const problems = new Map<string, string>();
    for (const id of this.quarantinedIds) if (!problems.has(id)) {
      const diagnostics = this.installed.get(id)?.diagnostics ?? [];
      problems.set(id, diagnostics.length ? diagnostics.join("; ") : "Explicit activation is required after recovery quarantine or archive replacement");
    }
    for (const [id, reason] of this.recoveryFailures)
      if (this.holdsRecovery(id) && !problems.has(id)) problems.set(id, reason);
    return [...problems].map(([id, reason]) => `Pack ${id}: ${reason}`);
  }
  private async persist(name: string, ids: Set<string>) {
    const temp = join(this.root, `${name}-${randomUUID()}.tmp`);
    await writeFile(temp, JSON.stringify([...ids]), { mode: 0o600 });
    await rename(temp, join(this.root, `${name}.json`));
  }
  private async writeReplacementJournal(id: string, journal: {
    candidateSha256: string; oldSha256: string | null; staged: string; backup: string; wasActive: boolean;
  }) {
    const path = join(this.root, `.replacement-${id}.json`), temp = `${path}.${randomUUID()}.tmp`;
    const file = await open(temp, "wx", 0o600);
    try { await file.writeFile(JSON.stringify({ version: 1, id, ...journal })); await file.sync(); }
    finally { await file.close(); }
    await rename(temp, path);
    const directory = await open(this.root, "r");
    try { await directory.sync(); } finally { await directory.close(); }
  }
  private async clearReplacementJournal(id: string) {
    await rm(join(this.root, `.replacement-${id}.json`), { force: true });
    const directory = await open(this.root, "r");
    try { await directory.sync(); } finally { await directory.close(); }
  }
  private async directoryArchiveSha256(dir: string, id: string): Promise<string | null | undefined> {
    try {
      const manifest: unknown = JSON.parse(await readFile(join(dir, "fleet-pack.json"), "utf8"));
      if (!validManifest(manifest) || manifest.id !== id) return;
      try {
        const metadata: unknown = JSON.parse(await readFile(join(dir, ".fleet-install.json"), "utf8"));
        if (record(metadata) && typeof metadata.archiveSha256 === "string" && /^[a-f0-9]{64}$/.test(metadata.archiveSha256))
          return metadata.archiveSha256;
      } catch {}
      return null;
    } catch { return; }
  }
  private async recoverReplacementTransactions() {
    for (const entry of await readdir(this.root)) {
      const match = /^\.replacement-([a-z0-9][a-z0-9._-]{0,63})\.json$/.exec(entry);
      if (!match) continue;
      const id = match[1], path = join(this.root, entry);
      const value: unknown = JSON.parse(await readFile(path, "utf8"));
      if (!record(value) || value.version !== 1 || value.id !== id ||
        typeof value.candidateSha256 !== "string" || !/^[a-f0-9]{64}$/.test(value.candidateSha256) ||
        (value.oldSha256 !== null && (typeof value.oldSha256 !== "string" || !/^[a-f0-9]{64}$/.test(value.oldSha256))) ||
        typeof value.staged !== "string" || !value.staged.startsWith(`${id}.`) || !value.staged.endsWith(".tmp") || value.staged.includes("/") ||
        typeof value.backup !== "string" || !value.backup.startsWith(`${id}-`) || value.backup.includes("/") ||
        typeof value.wasActive !== "boolean") throw invalid(`Invalid interrupted pack replacement journal for ${id}`);
      const finalDir = join(this.root, id), stagedDir = join(this.root, value.staged);
      const backupDir = join(this.root, ".replaced", value.backup);
      const finalSha = await this.directoryArchiveSha256(finalDir, id);
      const stagedSha = await this.directoryArchiveSha256(stagedDir, id);
      const backupSha = await this.directoryArchiveSha256(backupDir, id);
      let restoredOld = false;
      if (finalSha === value.candidateSha256) {
        await rm(stagedDir, { recursive: true, force: true });
      } else if (finalSha !== undefined && (value.oldSha256 === null || finalSha === value.oldSha256)) {
        await rm(stagedDir, { recursive: true, force: true });
        restoredOld = true;
      } else if (finalSha === undefined && stagedSha === value.candidateSha256) {
        await rename(stagedDir, finalDir);
      } else if (finalSha === undefined && backupSha !== undefined && (value.oldSha256 === null || backupSha === value.oldSha256)) {
        await rename(backupDir, finalDir);
        restoredOld = true;
      } else throw invalid(`Could not recover interrupted pack replacement for ${id}`);
      if (restoredOld && value.wasActive && !this.quarantinedIds.has(id)) {
        this.activeIds.add(id);
        this.drainingIds.delete(id);
        await this.persist("active", this.activeIds);
        await this.persist("draining", this.drainingIds);
      }
      await this.clearReplacementJournal(id);
    }
  }
  list() {
    return [...this.installed.values()].map(({ manifest, active, lifecycle, diagnostics, archiveSha256 }) => {
      const failure = this.recoveryFailures.get(manifest.id);
      return {
        ...manifest,
        installed: true as const, compatibilityDiagnostics: diagnostics, archiveSha256, builtIn: false,
        // Agent-scope packs have no core activation state: they report per-agent selection through AgentPackState.
        ...(manifest.activation === "core" ? { active, lifecycle } : {}),
        // Activation failures surface per pack instead of pausing device recovery (#166).
        ...(failure ? { error: failure, activationState: "inactive due to error" as const } : {}),
      };
    });
  }
  isActive(id: string) { return this.installed.get(id)?.lifecycle === "active"; }
  isLoaded(id: string) { return this.installed.get(id)?.runtime !== undefined; }
  /** Agent-scope packs have no core activation: their runtime loads whenever the pack is installed, so per-agent
   *  selection is all that gates availability. Loaded runtimes report lifecycle "active" for admission, but stay
   *  outside activeIds so recovery never treats them as core-activated. */
  private async loadAgentRuntime(item: Installed) {
    if (item.manifest.activation !== "agent" || !item.manifest.runtime?.backendEntry) return;
    if (item.runtime) return;
    if (item.diagnostics.length) throw invalid(item.diagnostics.join("; "));
    const router = Router(), recoveryRouter = Router();
    try {
      const mod = await import(`${pathToFileURL(join(item.dir, item.manifest.runtime.backendEntry)).href}?sha256=${item.archiveSha256 ?? randomUUID()}`) as FleetPackModule;
      if (typeof mod.register !== "function") throw invalid("Backend pack must export register(host, context)");
      const host: PackHost = this.store.createPackHost(item.manifest, item.dir, router, recoveryRouter);
      const runtime = await mod.register(host, context);
      if (!runtime || typeof runtime.session !== "function" || typeof runtime.quiesce !== "function" || typeof runtime.dispose !== "function")
        throw invalid("register() must return a PackRuntime");
      await this.store.installPackRuntime(item.manifest.id, runtime);
      item.runtime = runtime; item.router = router; item.recoveryRouter = recoveryRouter;
      item.active = true; item.lifecycle = "active";
      this.loadedOrder.push(item.manifest.id);
      this.store.resumePackServices(item.manifest.id);
      this.changed();
    } catch (error) {
      item.active = false; item.lifecycle = "inactive";
      await this.store.removePackRuntime(item.manifest.id).catch(() => {});
      await this.store.closePackServices(item.manifest.id).catch(() => {});
      throw invalid(`Could not activate pack ${item.manifest.id}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  /** Quiesce and unload an agent-scope pack's runtime (replacement, uninstall, or restore refresh). */
  private async unloadAgentRuntime(item: Installed) {
    if (!item.runtime) return;
    const id = item.manifest.id;
    this.stoppedRouters.add(id);
    try { await item.runtime.quiesce(context); }
    finally { this.stoppedRouters.delete(id); }
    await this.store.removePackRuntime(id);
    await this.store.closePackServices(id).catch(() => {});
    item.active = false; item.lifecycle = "inactive";
    item.runtime = undefined; item.router = undefined; item.recoveryRouter = undefined;
    this.loadedOrder = this.loadedOrder.filter((loaded) => loaded !== id);
  }
  private activationOrder(roots: Iterable<string>) {
    const order: Installed[] = [], visited = new Set<string>(), visiting = new Set<string>();
    const visit = (id: string) => {
      const item = this.installed.get(id);
      if (!item) throw notFound(`Required pack ${id} is not installed`);
      if (item.manifest.activation !== "core") throw invalid(`Pack ${id} cannot activate as a core pack`);
      if (item.diagnostics.length) throw invalid(`Pack ${id} is incompatible: ${item.diagnostics.join("; ")}`);
      if (visiting.has(id)) throw invalid(`Pack dependency cycle includes ${id}`);
      if (visited.has(id)) return;
      visiting.add(id);
      for (const dependency of item.manifest.requires ?? []) {
        visit(dependency);
        const range = item.manifest.compatibility?.packVersions?.[dependency];
        if (range && (!validRange(range) || !satisfies(this.installed.get(dependency)!.manifest.version, range)))
          throw invalid(`Pack ${id} requires ${dependency} ${range}`);
      }
      visiting.delete(id); visited.add(id); order.push(item);
    };
    for (const id of roots) visit(id);
    return order;
  }
  install(archive: Buffer) { return this.serialize(() => this.installNow(archive)); }
  replace(archive: Buffer, expectedArchiveSha256: string) {
    return this.serialize(() => this.installNow(archive, expectedArchiveSha256));
  }
  /** Operator-explicit bundle refresh: replaces differing installed bytes even over durable work (#166). */
  upgrade(archive: Buffer) { return this.serialize(() => this.installNow(archive, undefined, { refresh: true })); }
  private async installNow(archive: Buffer, expectedArchiveSha256?: string, options?: { refresh?: boolean }) {
    let files: Map<string, Buffer>, manifest: FleetPackManifest;
    try {
      files = readPackArchive(archive);
      manifest = validatePackFiles(files, { sdk: 1, fleetApi: 1, piDurable: PI_DURABLE_VERSION });
    } catch (error) { throw invalid(error instanceof Error ? error.message : String(error)); }
    const diagnostics = this.diagnostics(manifest);
    if (diagnostics.length) throw invalid(diagnostics.join("; "));
    const archiveSha256 = createHash("sha256").update(archive).digest("hex");
    const existing = this.installed.get(manifest.id);
    const installedEntry = () => this.list().find((pack) => pack.id === manifest.id)!;
    // Captured before any draining clears activation state or the runtime.
    const wasActive = existing ? this.activeIds.has(manifest.id) : false;
    const hadAgentRuntime = existing?.manifest.activation === "agent" && (existing.runtime !== undefined || existing.active) || false;
    let legacyReplacement = false;
    if (expectedArchiveSha256 === undefined && !options?.refresh) {
      if (existing?.archiveSha256 === archiveSha256) return installedEntry();
      if (existing && (!existing.diagnostics.length || existing.lifecycle !== "inactive" || existing.runtime))
        throw invalid(`Pack ${manifest.id} is already installed with different or unknown archive bytes; use a reviewed upgrade or an explicit bundle refresh to replace it`);
      legacyReplacement = existing !== undefined;
    } else if (expectedArchiveSha256 !== undefined) {
      if (!/^[a-f0-9]{64}$/.test(expectedArchiveSha256) || !existing ||
        existing.archiveSha256 !== expectedArchiveSha256 || !valid(existing.manifest.version) ||
        !valid(manifest.version) || !gt(manifest.version, existing.manifest.version))
        throw invalid(`Pack ${manifest.id} no longer matches the reviewed update baseline`);
      const dependents = [...this.installed.values()].filter(item => item.manifest.requires?.includes(manifest.id));
      if (dependents.some(item => item.lifecycle !== "inactive"))
        throw new ApiFault("conflict", `Cannot update ${manifest.id}; an active or draining dependent pack requires it`);
      for (const item of dependents) {
        const range = item.manifest.compatibility?.packVersions?.[manifest.id];
        if (range && (!validRange(range) || !satisfies(manifest.version, range)))
          throw new ApiFault("conflict", `Cannot update ${manifest.id}; pack ${item.manifest.id} requires ${range}`);
      }
      // Live work drains within a bounded window instead of hard-failing the upgrade (#166).
      await this.drainForReplacement(manifest.id);
    } else if (existing) {
      // Refresh of an existing install: identical bytes are a no-op; older versions are refused.
      if (existing.archiveSha256 === archiveSha256) return installedEntry();
      if (!valid(existing.manifest.version) || !valid(manifest.version) || lt(manifest.version, existing.manifest.version))
        throw invalid(`Bundle refresh for ${manifest.id} refused: ${manifest.version} is older than the installed ${existing.manifest.version}`);
      const dependents = [...this.installed.values()].filter(item => item.manifest.requires?.includes(manifest.id));
      if (dependents.some(item => item.lifecycle !== "inactive"))
        throw new ApiFault("conflict", `Cannot update ${manifest.id}; an active or draining dependent pack requires it`);
      for (const item of dependents) {
        const range = item.manifest.compatibility?.packVersions?.[manifest.id];
        if (range && (!validRange(range) || !satisfies(manifest.version, range)))
          throw new ApiFault("conflict", `Cannot update ${manifest.id}; pack ${item.manifest.id} requires ${range}`);
      }
      // The refresh proceeds even over durable work: the bytes swap now, and the live runtime refresh
      // defers per session with an honest persisted notice instead of failing the upgrade (#191).
    }
    const dir = join(this.root, manifest.id), temp = `${dir}.${randomUUID()}.tmp`;
    let previous: string | undefined;
    let journalWritten = false;
    let swapped = false;
    let hotRefreshed = false;
    await mkdir(temp, { recursive: true, mode: 0o700 });
    try {
      for (const [name, data] of files) {
        const target = resolve(temp, name);
        if (!target.startsWith(`${resolve(temp)}${sep}`)) throw invalid("Unsafe extracted path");
        await mkdir(join(target, ".."), { recursive: true, mode: 0o700 });
        await writeFile(target, data, { mode: 0o600, flag: "wx" });
      }
      await writeFile(join(temp, ".fleet-install.json"), JSON.stringify({ archiveSha256 }), { mode: 0o600, flag: "wx" });
      const metadataFile = await open(join(temp, ".fleet-install.json"), "r");
      try { await metadataFile.sync(); } finally { await metadataFile.close(); }
      for (const name of files.keys()) {
        const file = await open(join(temp, name), "r");
        try { await file.sync(); } finally { await file.close(); }
      }
      const stagedDirectories = new Set([temp]);
      for (const name of files.keys()) {
        const parts = name.split("/");
        for (let count = 1; count < parts.length; count++) stagedDirectories.add(join(temp, ...parts.slice(0, count)));
      }
      for (const path of stagedDirectories) {
        const directory = await open(path, "r");
        try { await directory.sync(); } finally { await directory.close(); }
      }
      const rootDirectory = await open(this.root, "r");
      try { await rootDirectory.sync(); } finally { await rootDirectory.close(); }
      // Activation-level validation of the candidate BEFORE the old version is torn down (#166).
      if (existing) await this.validateStagedActivation(temp, manifest, archiveSha256);
      if (existing) {
        const archiveRoot = join(this.root, ".replaced");
        await mkdir(archiveRoot, { recursive: true, mode: 0o700 });
        previous = join(archiveRoot, `${manifest.id}-${existing.archiveSha256 ?? randomUUID()}`);
        try { await readFile(join(previous, "fleet-pack.json")); previous += `-${randomUUID()}`; }
        catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
        await this.writeReplacementJournal(manifest.id, {
          candidateSha256: archiveSha256, oldSha256: existing.archiveSha256 ?? null,
          staged: temp.slice(this.root.length + 1), backup: previous.slice(archiveRoot.length + 1), wasActive,
        });
        journalWritten = true;
      }
      if (existing) {
        if (legacyReplacement) {
          const requires = (root: string, target: string, seen = new Set<string>()): boolean => {
            if (root === target) return true;
            if (seen.has(root)) return false;
            seen.add(root);
            return this.installed.get(root)?.manifest.requires?.some(dependency => requires(dependency, target, seen)) ?? false;
          };
          for (const root of new Set([...this.activeIds, ...this.drainingIds])) if (requires(root, manifest.id)) {
            this.quarantinedIds.add(root);
            this.activeIds.delete(root);
            this.drainingIds.delete(root);
          }
          await this.persist("quarantined", this.quarantinedIds);
          await this.persist("active", this.activeIds);
          await this.persist("draining", this.drainingIds);
        }
        if (expectedArchiveSha256 !== undefined) {
          if (existing.lifecycle === "active" || existing.runtime) await this.deactivateNow(manifest.id);
          if (existing.lifecycle !== "inactive" || existing.runtime)
            throw new ApiFault("conflict", `Cannot update ${manifest.id}; it could not be safely unloaded`);
        }
        if (!previous) throw invalid("Replacement transaction was not prepared");
        await rename(existing.dir, previous);
        try { await rename(temp, dir); }
        catch (error) { await rename(previous, existing.dir); throw error; }
        const directory = await open(this.root, "r");
        try { await directory.sync(); } finally { await directory.close(); }
      } else await rename(temp, dir);
      swapped = true;
      this.installed.set(manifest.id, { manifest, dir, active: false, lifecycle: "inactive", diagnostics, archiveSha256 });
      if (existing && existing.runtime !== undefined) {
        // Hot upgrade over a loaded runtime: force already-open sessions onto the new module (#191).
        hotRefreshed = true;
        try { await this.refreshLoadedRuntime(this.installed.get(manifest.id)!, existing, wasActive); }
        catch (error) {
          this.recoveryFailures.set(manifest.id, error instanceof Error ? error.message : String(error));
          if (previous) await this.rollbackReplacement(manifest.id, dir, previous, existing, wasActive, false).catch(() => {});
          throw error;
        }
      }
      // Agent-scope packs become available immediately after installation; reviewed updates reload them too.
      else try { await this.loadAgentRuntime(this.installed.get(manifest.id)!); }
      catch (error) {
        this.recoveryFailures.set(manifest.id, error instanceof Error ? error.message : String(error));
        if (existing) await this.rollbackReplacement(manifest.id, dir, previous!, existing, wasActive, hadAgentRuntime);
        throw error;
      }
    } catch (error) {
      await rm(temp, { recursive: true, force: true });
      if (!swapped && journalWritten && existing) {
        const finalSha = await this.directoryArchiveSha256(dir, manifest.id);
        if (finalSha !== undefined && finalSha !== archiveSha256 && (existing.archiveSha256 === undefined || finalSha === existing.archiveSha256)) {
          if (wasActive && !this.quarantinedIds.has(manifest.id)) {
            this.activeIds.add(manifest.id);
            this.drainingIds.delete(manifest.id);
            await this.persist("active", this.activeIds);
            await this.persist("draining", this.drainingIds);
          }
          await this.clearReplacementJournal(manifest.id);
        }
      }
      throw error;
    }
    await this.store.recoverPackSessions();
    if (journalWritten) await this.clearReplacementJournal(manifest.id);
    // A previously active pack resumes on the new version; a failing reactivation stays surfaced as
    // "inactive due to error" without failing the completed upgrade (#166). The hot-refresh path
    // already activated in place, so its per-session failures stay surfaced there (#191).
    if (existing && wasActive && !hotRefreshed) {
      try { await this.activateInner(manifest.id); }
      catch (error) { console.error(`[pack upgrade] ${manifest.id} replaced, but reactivation failed: ${String(error)}`); }
    }
    this.changed();
    return installedEntry();
  }

  /** Build a fresh runtime module instance (with cache-busting import) for the given directory. */
  private async buildRuntime(item: { manifest: FleetPackManifest; dir: string; archiveSha256?: string }) {
    const router = Router(), recoveryRouter = Router();
    const backendEntry = item.manifest.runtime?.backendEntry;
    if (!backendEntry) throw invalid("Pack has no backend runtime entry");
    const mod = await import(`${pathToFileURL(join(item.dir, backendEntry)).href}?sha256=${item.archiveSha256 ?? randomUUID()}`) as FleetPackModule;
    if (typeof mod.register !== "function") throw invalid("Backend pack must export register(host, context)");
    const host: PackHost = this.store.createPackHost(item.manifest, item.dir, router, recoveryRouter);
    const runtime = await mod.register(host, context);
    if (!runtime || typeof runtime.session !== "function" || typeof runtime.quiesce !== "function" || typeof runtime.dispose !== "function")
      throw invalid("register() must return a PackRuntime");
    return { runtime, router, recoveryRouter };
  }

  /** Hot-upgrade path: replace a runtime that is already loaded in the live process and force
   *  already-open sessions that contribute the pack onto the new module without a core restart (#191). */
  private async refreshLoadedRuntime(item: Installed, existing: Installed, wasActive: boolean): Promise<boolean> {
    const id = item.manifest.id;
    const prior = this.store.packRuntime(id);
    if (!prior) {
      // The previous runtime was already unloaded (e.g. the reviewed-replace drain): load normally.
      await this.loadAgentRuntime(item);
      return false;
    }
    // Swap safety FIRST: building the new module runs its register() side effects, which must never
    // happen while a session still has pack work in flight (#191).
    const busy = await this.store.packBusySessions(id);
    if (busy.length) {
      item.active = existing.active; item.lifecycle = existing.lifecycle;
      item.runtime = existing.runtime; item.router = existing.router; item.recoveryRouter = existing.recoveryRouter;
      this.pendingRefresh.set(id, wasActive);
      this.store.notePackUpgradeDeferral(id, busy.length,
        `Pack ${id} was upgraded to ${item.manifest.version}, but a session has in-flight pack work; the session keeps running ${existing.manifest.version} until the work settles and the runtime reloads, or the session is restarted`);
      this.changed();
      return true;
    }
    const built = await this.buildRuntime(item);
    // Restore the lifecycle pointers first: the store consults isActive() for admission boundaries.
    item.active = existing.active; item.lifecycle = existing.lifecycle;
    const result = await this.store.refreshPackRuntime(id, built.runtime);
    if (result.deferred.length) {
      // Swap safety: keep the previous module serving; retry automatically once live work settles (#191).
      item.runtime = existing.runtime; item.router = existing.router; item.recoveryRouter = existing.recoveryRouter;
      this.pendingRefresh.set(id, wasActive);
      this.store.notePackUpgradeDeferral(id, result.deferred.length,
        `Pack ${id} was upgraded to ${item.manifest.version}, but a session has in-flight pack work; the session keeps running ${existing.manifest.version} until the work settles and the runtime reloads, or the session is restarted`);
      this.changed();
      return true;
    }
    item.runtime = built.runtime; item.router = built.router; item.recoveryRouter = built.recoveryRouter;
    this.store.resumePackServices(id);
    this.changed();
    return false;
  }

  /** Retry a deferred hot refresh once the pack's live work has settled (#191). */
  private async retryDeferredRefresh(id: string) {
    const wasActive = this.pendingRefresh.get(id);
    if (wasActive === undefined) return;
    if (await this.store.packHasLiveWork(id)) return;
    const item = this.installed.get(id);
    if (!item) { this.pendingRefresh.delete(id); this.store.clearPackUpgradeDeferral(id); return; }
    if (item.manifest.activation === "agent") {
      await this.unloadAgentRuntime(item);
      try { await this.loadAgentRuntime(item); }
      catch (error) { this.pendingRefresh.set(id, wasActive); throw error; }
    } else {
      if (item.lifecycle === "draining") await this.finishDrainingNow();
      else if (item.lifecycle === "active" || item.runtime) await this.deactivateNow(id);
      if (item.lifecycle !== "inactive" || item.runtime) return;
      if (wasActive || this.activeIds.has(id)) {
        try { await this.activateInner(id); }
        catch (error) { this.pendingRefresh.set(id, wasActive); throw error; }
      }
    }
    this.pendingRefresh.delete(id);
    this.store.clearPackUpgradeDeferral(id);
    this.changed();
  }

  /** Import the staged backend entry at activation level before any teardown (#166). */
  private async validateStagedActivation(dir: string, manifest: FleetPackManifest, archiveSha256: string) {
    if (!manifest.runtime?.backendEntry) return;
    const mod = await import(`${pathToFileURL(join(dir, manifest.runtime.backendEntry)).href}?sha256=${archiveSha256}`) as FleetPackModule;
    if (typeof mod.register !== "function") throw invalid("Backend pack must export register(host, context)");
  }

  /** A failed post-swap activation restores the previous archive bytes byte-identically (#166). */
  private async rollbackReplacement(id: string, dir: string, previous: string, existing: Installed, wasActive: boolean, reloadAgentRuntime = false) {
    const discard = join(this.root, `${id}.failed-${randomUUID()}`);
    await rename(dir, discard);
    try { await rename(previous, dir); }
    catch (error) { await rename(discard, dir); throw error; }
    await rm(discard, { recursive: true, force: true });
    this.installed.set(id, existing);
    if (reloadAgentRuntime) {
      try { await this.loadAgentRuntime(existing); this.recoveryFailures.delete(id); }
      catch (error) { this.recoveryFailures.set(id, error instanceof Error ? error.message : String(error)); }
    }
    if (wasActive && !this.quarantinedIds.has(id)) {
      this.activeIds.add(id);
      this.drainingIds.delete(id);
      await this.persist("active", this.activeIds);
      await this.persist("draining", this.drainingIds);
    }
    await this.clearReplacementJournal(id);
    this.changed();
  }

  /** Quiesce live work and wait for it to settle before replacing an installed pack (#166). */
  private async drainForReplacement(id: string) {
    const item = this.installed.get(id);
    if (!item || !(await this.store.packHasLiveWork(id))) return;
    const wasActive = item.lifecycle === "active" || this.activeIds.has(id);
    try {
      if (item.manifest.activation === "core" && item.lifecycle === "active") {
        await this.beginCoreDrain(id);
      } else if (item.runtime) {
        // Agent-scope runtimes have no core draining lifecycle: quiesce in-flight work without unloading.
        this.stoppedRouters.add(id);
        try { await item.runtime.quiesce(context); }
        finally { this.stoppedRouters.delete(id); }
      }
      const deadline = Date.now() + this.drainTimeoutMs;
      while (await this.store.packHasLiveWork(id)) {
        if (Date.now() >= deadline) {
          throw new ApiFault("conflict", `Cannot update ${id}; live work did not settle within ${this.drainTimeoutMs}ms; nothing was replaced`);
        }
        await delay(100);
      }
    } catch (error) {
      // A refused upgrade must leave the device as it was: an active pack keeps running its live work.
      if (wasActive) {
        try { await this.restoreDrainedPack(id); }
        catch (restoreError) {
          console.error(`[pack upgrade] ${id}: failed to restore the active pack after refusing an upgrade: ${String(restoreError)}`);
        }
      }
      throw error;
    }
    if (item.manifest.activation === "core") await this.finishDrainingNow();
    else await this.unloadAgentRuntime(item);
    if (item.lifecycle !== "inactive" || item.runtime)
      throw new ApiFault("conflict", `Cannot update ${id}; it could not be safely unloaded after draining`);
  }
  private async start(item: Installed, draining = false) {
    if (item.runtime || item.lifecycle === "active" || item.lifecycle === "draining") return;
    if (item.diagnostics.length) throw invalid(item.diagnostics.join("; "));
    const router = Router(), recoveryRouter = Router();
    let runtime: PackRuntime | undefined;
    try {
      if (item.manifest.runtime?.backendEntry) {
        const mod = await import(`${pathToFileURL(join(item.dir, item.manifest.runtime.backendEntry)).href}?sha256=${item.archiveSha256 ?? randomUUID()}`) as FleetPackModule;
        if (typeof mod.register !== "function") throw invalid("Backend pack must export register(host, context)");
        const host: PackHost = this.store.createPackHost(item.manifest, item.dir, router, recoveryRouter);
        runtime = await mod.register(host, context);
        if (!runtime || typeof runtime.session !== "function" || typeof runtime.quiesce !== "function" || typeof runtime.dispose !== "function")
          throw invalid("register() must return a PackRuntime");
        item.active = !draining; item.lifecycle = draining ? "draining" : "active";
        if (draining) await runtime.quiesce(context);
        await this.store.installPackRuntime(item.manifest.id, runtime);
      }
      item.runtime = runtime; item.router = router; item.recoveryRouter = recoveryRouter;
      item.active = !draining; item.lifecycle = draining ? "draining" : "active";
      this.loadedOrder.push(item.manifest.id);
      this.store.resumePackServices(item.manifest.id);
    } catch (error) {
      item.active = false; item.lifecycle = "inactive";
      await this.store.removePackRuntime(item.manifest.id).catch(() => {});
      await this.store.closePackServices(item.manifest.id).catch(() => {});
      await runtime?.dispose(context).catch(() => {});
      throw invalid(`Could not activate pack ${item.manifest.id}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  activate(id: string) { return this.serialize(() => this.activateInner(id)); }
  private async activateInner(id: string) {
    const order = this.activationOrder([id]);
    for (const item of order) if (item.lifecycle === "draining") throw new ApiFault("conflict", `Pack ${item.manifest.id} is draining; finish its live work before reactivation`);
    // Persist recovery requirement before executing pack code or publishing definitions.
    const next = new Set(this.activeIds); next.add(id);
    await this.persist("active", next); this.activeIds = next;
    for (const item of order) this.quarantinedIds.delete(item.manifest.id);
    await this.persist("quarantined", this.quarantinedIds);
    await this.restore();
    // An isolated activation failure must fail this activation, not every pack's (#166).
    if (this.recoveryFailures.has(id)) {
      await this.store.recoverPackSessions();
      this.changed();
      throw new ApiFault("unavailable", `Pack ${id}: ${this.recoveryFailures.get(id)}`);
    }
    const problems = this.recoveryProblems();
    if (problems.length) {
      await this.store.recoverPackSessions();
      this.changed();
      throw new ApiFault("unavailable", problems.join("; "));
    }
    try { await this.store.recoverPackSessions(); }
    catch (error) {
      // A loaded runtime is not recovery-ready until every saved session has its definitions.
      this.quarantinedIds.add(id);
      await this.persist("quarantined", this.quarantinedIds);
      throw error;
    }
    this.changed();
  }
  deactivate(id: string) { return this.serialize(async () => {
    const item = this.installed.get(id);
    if (!item) throw notFound(`Installed pack ${id} not found`);
    if (item.manifest.activation === "agent")
      throw invalid("Agent-scope packs have no core activation; per-agent selection controls their availability");
    await this.deactivateNow(id);
  }); }
  private async deactivateNow(id: string) {
    if (!this.installed.has(id)) throw notFound(`Installed pack ${id} not found`);
    const item = this.installed.get(id)!;
    if (item.manifest.activation === "agent") {
      // No draining lifecycle: agent packs have no core-admitted durable work, only live session contributions.
      await this.unloadAgentRuntime(item);
      this.changed();
      return;
    }
    await this.beginCoreDrain(id);
    await this.finishDrainingNow();
    this.changed();
  }

  /** Quiesce live work and close admission without unloading the runtime (#166). */
  private async beginCoreDrain(id: string) {
    const roots = new Set(this.activeIds); roots.delete(id);
    const needed = new Set(this.activationOrder(roots).map((item) => item.manifest.id));
    if (needed.has(id)) {
      const dependents = [...roots].filter((root) => this.activationOrder([root]).some((item) => item.manifest.id === id));
      throw new ApiFault("conflict", `Cannot deactivate ${id}; required by active pack ${dependents.join(", ")}`);
    }
    const order = this.activationOrder(new Set([...this.activeIds, ...this.drainingIds])).reverse().filter((item) => !needed.has(item.manifest.id));
    const draining = new Set(this.drainingIds);
    for (const item of order) draining.add(item.manifest.id);
    // Draining metadata first: even a crash between these writes restores required definitions.
    await this.persist("draining", draining); this.drainingIds = draining;
    await this.persist("active", roots); this.activeIds = roots;
    for (const item of order) {
      this.stoppedRouters.add(item.manifest.id);
      try {
        await item.runtime?.quiesce(context);
        await this.store.capturePackDrain(item.manifest.id);
        item.active = false; item.lifecycle = "draining";
      } finally { this.stoppedRouters.delete(item.manifest.id); }
    }
  }

  /** A refused upgrade restores the drained pack's active state; its runtime was never unloaded. */
  private async restoreDrainedPack(id: string) {
    const item = this.installed.get(id);
    if (!item || !this.drainingIds.has(id)) return;
    const next = new Set(this.activeIds); next.add(id);
    await this.persist("active", next); this.activeIds = next;
    const draining = new Set(this.drainingIds); draining.delete(id);
    await this.persist("draining", draining); this.drainingIds = draining;
    item.active = true; item.lifecycle = "active";
    for (const harness of this.store.openedHarnesses()) await this.store.clearPackDrainBoundary(id, harness);
    this.changed();
  }
  finishDraining() { return this.serialize(() => this.finishDrainingNow()); }
  private async finishDrainingNow() {
    const order = this.activationOrder(this.drainingIds).reverse();
    let changed = false;
    for (const { manifest: { id } } of order) {
      const item = this.installed.get(id);
      if ([...this.installed.values()].some((other) => other.lifecycle !== "inactive" && other.manifest.requires?.includes(id))) continue;
      if (!item || item.lifecycle !== "draining" || await this.store.packHasLiveWork(id)) continue;
      await this.store.removePackRuntime(id);
      await this.store.closePackServices(id);
      await item.runtime?.dispose(context);
      item.runtime = undefined; item.router = undefined; item.recoveryRouter = undefined; item.lifecycle = "inactive";
      this.drainingIds.delete(id);
      this.loadedOrder = this.loadedOrder.filter((loaded) => loaded !== id);
      await this.persist("draining", this.drainingIds);
      changed = true;
    }
    if (changed) this.changed();
  }
  async quiesce() {
    await this.operation;
    const errors: unknown[] = [];
    for (const id of [...this.loadedOrder].reverse()) {
      try { await this.installed.get(id)?.runtime?.quiesce(context); } catch (error) { errors.push(error); }
    }
    if (errors.length) throw new AggregateError(errors, "Could not quiesce packs");
  }
  /** Store closes every session/service harness before releasing pack resources. */
  async close() {
    await this.operation;
    this.pendingRefresh.clear();
    if (this.refreshRetryTimer) { clearTimeout(this.refreshRetryTimer); this.refreshRetryTimer = undefined; }
    const errors: unknown[] = [];
    for (const id of [...this.loadedOrder].reverse()) {
      const item = this.installed.get(id)!;
      try { await item.runtime?.dispose(context); } catch (error) { errors.push(error); }
      item.runtime = undefined; item.router = undefined; item.recoveryRouter = undefined;
    }
    this.loadedOrder = [];
    if (errors.length) throw new AggregateError(errors, "Could not dispose packs");
  }
  dispatch(req: Request, res: Response, next: NextFunction) {
    const routers = [...this.installed.values()].flatMap((pack) => [
      ...(pack.lifecycle === "active" && !this.stoppedRouters.has(pack.manifest.id) && pack.router ? [pack.router] : []),
      ...(pack.lifecycle !== "inactive" && pack.recoveryRouter ? [pack.recoveryRouter] : []),
    ]);
    const run = (index: number): void => {
      const router = routers[index];
      if (!router) return next();
      router(req, res, (error?: unknown) => error ? next(error) : run(index + 1));
    };
    run(0);
  }
  uninstall(id: string, force = false) { return this.serialize(async () => {
    const item = this.installed.get(id);
    if (!item) throw notFound(`Installed pack ${id} not found`);
    if (item.lifecycle === "draining")
      throw new ApiFault("conflict", `Cannot uninstall ${id}; it is still draining live work; retry once it settles`);
    if (!force && await this.store.packHasReferences(id))
      throw new ApiFault("conflict", `Cannot uninstall ${id}; durable work or managed agents still reference it${await this.store.uninstallBlockers(id)}`);
    const dependents = [...this.installed.values()].filter((other) => other.manifest.requires?.includes(id));
    if (dependents.length) throw new ApiFault("conflict", `Cannot uninstall ${id}; required by ${dependents.map((other) => other.manifest.id).join(", ")}`);
    if (item.active || this.activeIds.has(id)) await this.deactivateNow(id);
    if (item.lifecycle !== "inactive") throw new ApiFault("conflict", `Pack ${id} is still draining`);
    this.quarantinedIds.delete(id); this.recoveryFailures.delete(id);
    await this.persist("quarantined", this.quarantinedIds);
    await rm(item.dir, { recursive: true, force: true }); this.installed.delete(id);
    await this.store.forgetPackMembers(id);
    await this.restore();
    await this.store.recoverPackSessions();
    this.changed();
  }); }
  async asset(id: string, name: string) {
    const item = this.installed.get(id);
    if (!item || item.lifecycle === "inactive") throw notFound(`Pack ${id} is not loaded`);
    const path = name.split("/").filter(Boolean);
    if (!name || path.some((x) => x === "." || x === ".." || x.includes("\\"))) throw notFound("Asset not found");
    try { return await readFile(resolve(item.dir, ...path)); } catch { throw notFound("Asset not found"); }
  }
}
