import { createHash, randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { mkdir, mkdtemp, open, readFile, rename, rm, realpath, type FileHandle } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { spawn } from "node:child_process";
import { gt, satisfies, valid as validVersion } from "semver";
import { inspectPack, isPrivatePackPath, MAX_PACK_ARCHIVE, type PackCompatibilityVersions } from "./pack-validation.js";
import type { FleetPackManifest } from "../../fleet-sdk/src/packs.js";
import type { PackDecisionInput, PackProposal, PackProposalInput, PackValidation } from "../../fleet-sdk/src/pack-workflow.js";
import { ApiFault, invalid, notFound } from "./errors.js";
import { embeddedBundle, embeddedFiles } from "./cli/embedded-bundle.js";
import { GUIDE_OUTPUT_LIMIT, splitGuideSections, type GuideSection } from "./pack-guide-sections.js";

/** Installed pack reference shown in the dynamic guide() header. */
interface InstalledPackSummary {
  id: string;
  version: string;
  archiveSha256?: string | null;
  builtIn: boolean;
  packageDirectory: string;
  editableSourceDirectory: string | null;
  components: Record<string, string[]>;
  editableSourceDiagnostic?: string;
}

/**
 * Full installed-pack JSON for the dynamic header, compacted if it would push
 * the header-dynamic section over the section output cap. Never drops a pack:
 * the listing stays authoritative (ids/versions/components), only verbosity is cut.
 */
const installedPacksJson = (installed: InstalledPackSummary[]) => {
  const full = JSON.stringify(installed);
  if (full.length <= GUIDE_OUTPUT_LIMIT / 2) return full;
  return JSON.stringify(installed.map(pack => ({
    id: pack.id,
    version: pack.version,
    archiveSha256: pack.archiveSha256,
    components: pack.components,
    ...(pack.editableSourceDiagnostic ? { editableSourceDiagnostic: pack.editableSourceDiagnostic } : {}),
  })));
};

export interface PackTarget { sessionId: string; agentId: string }
export interface PackWorkflowAdapter {
  dataDir: string;
  /** Backend package directory containing scripts/ and prompts/. */
  codeDir: string;
  versions: PackCompatibilityVersions;
  /** Locally built, trusted validator image; never supplied by a candidate. */
  validationImage?: string;
  packs: {
    list(): Array<FleetPackManifest & { archiveSha256?: string; active?: boolean }>;
    install(archive: Buffer): Promise<unknown>;
    replace?(archive: Buffer, expectedArchiveSha256: string): Promise<unknown>;
    activate(id: string): Promise<unknown>;
  };
  resolveAgent(target: PackTarget): Promise<{ cwd: string }>;
  /** Exact selection, not all optional extensions. Must be idempotent by receiptKey. */
  setAgentPack(target: PackTarget, packId: string, extensions: string[], receiptKey: string): Promise<void>;
  /** Commit fleet.pack-review {version:1,proposalId} once by receiptKey. */
  appendReview(target: PackTarget, proposalId: string, receiptKey: string): Promise<void>;
  notify(): void;
}

const hash = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
const message = (error: unknown) => error instanceof Error ? error.message : String(error);
const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);

async function durableWrite(path: string, bytes: string | Buffer, mode = 0o600) {
  const temp = `${path}.${randomUUID()}.tmp`;
  const file = await open(temp, "wx", mode);
  try { await file.writeFile(bytes); await file.sync(); } finally { await file.close(); }
  await rename(temp, path);
  const dir = await open(dirname(path), "r");
  try { await dir.sync(); } finally { await dir.close(); }
}

async function command(args: string[], timeout: number): Promise<{ code: number; output: string; stdout: string }> {
  const { promise, resolve: done, reject } = Promise.withResolvers<{ code: number; output: string; stdout: string }>();
  const child = spawn("docker", args, { stdio: ["ignore", "pipe", "pipe"], env: { PATH: process.env.PATH ?? "/usr/bin:/bin" } });
  let output = "", stdout = "", settled = false;
  const capture = (bytes: Buffer) => { if (output.length < 32768) output += bytes.toString("utf8").slice(0, 32768 - output.length); };
  child.stdout.on("data", (bytes: Buffer) => { capture(bytes); if (stdout.length < 32768) stdout += bytes.toString("utf8").slice(0, 32768 - stdout.length); });
  child.stderr.on("data", capture);
  const timer = setTimeout(() => child.kill("SIGKILL"), timeout);
  child.on("error", error => { if (!settled) { settled = true; clearTimeout(timer); reject(error); } });
  child.on("close", code => { if (!settled) { settled = true; clearTimeout(timer); done({ code: code ?? -1, output, stdout }); } });
  return promise;
}

/** Trusted orchestrator supervises an HTTP-probed backend child; candidate stdout never decides success. */
export async function validatePackRuntime(archive: string, image = "fleet-pack-validator:local"): Promise<PackValidation["runtime"]> {
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._/@:-]*$/.test(image)) throw invalid("Invalid trusted validator image name");
  let imageId: string;
  try {
    const available = await command(["image", "inspect", "--format", "{{.Id}}", image], 15000);
    imageId = available.stdout.trim();
    if (available.code !== 0 || !/^sha256:[a-f0-9]{64}$/.test(imageId)) return { status: "not-run", reason: "Docker or trusted validator image unavailable. Run scripts/build-pack-validator.ts first." };
  } catch (error) { return { status: "not-run", reason: `Docker unavailable: ${message(error)}` }; }
  const name = `fleet-pack-validation-${randomUUID()}`, started = Date.now();
  try {
    const expectedSha256 = hash(await readFile(archive));
    const result = await command(["run", "--rm", "--pull", "never", "--name", name, "--network", "none", "--read-only", "--user", "0:0", "--cap-drop", "ALL", "--cap-add", "SETUID", "--cap-add", "SETGID", "--cap-add", "KILL", "--cap-add", "DAC_READ_SEARCH", "--security-opt", "no-new-privileges", "--pids-limit", "128", "--memory", "768m", "--cpus", "1", "--tmpfs", "/tmp:rw,nosuid,nodev,size=256m,mode=1777", "--tmpfs", "/work:rw,nosuid,nodev,size=256m,uid=1000,gid=1000,mode=755", "--mount", `type=bind,src=${resolve(archive)},dst=/candidate.zip,readonly`, "--env", "HOME=/work/home", "--env", "FLEET_HOME=/work/fleet", "--env", "FLEET_DATA_DIR=/work/fleet", "--env", "FLEET_ENV_FILE=/work/absent.env", imageId], 120000);
    let evidence: unknown;
    try { evidence = JSON.parse(result.stdout.trim()); } catch { /* Missing trusted report is a failure, even on exit 0. */ }
    const passed = result.code === 0 && record(evidence) && evidence.version === 1 && evidence.status === "passed" && evidence.sha256 === expectedSha256 && Array.isArray(evidence.checks) && evidence.checks.length > 0 && evidence.checks.every(check => typeof check === "string");
    return { status: passed ? "passed" : "failed", isolation: "docker", imageId, exitCode: result.code, output: result.output, durationMs: Date.now() - started, ...(record(evidence) && Array.isArray(evidence.checks) ? { checks: evidence.checks.filter((check): check is string => typeof check === "string") } : {}), reason: passed ? "Trusted orchestrator completed the listed HTTP lifecycle/catalog checks against a separate disposable real backend child. Validator did not invoke jobs; not a security audit." : "Isolated real-core lifecycle probes failed, timed out, or did not return matching trusted completion evidence." };
  } catch (error) { return { status: "failed", isolation: "docker", imageId, reason: message(error), durationMs: Date.now() - started }; }
  finally { await command(["rm", "-f", name], 15000).catch(() => undefined); }
}

type Ledger = { version: 1; proposals: PackProposal[]; receipts: Record<string, string> };
export class PackWorkflow {
  private ledger: Ledger = { version: 1, proposals: [], receipts: {} };
  private operation: Promise<unknown> = Promise.resolve();
  private closing = false;
  private validations = new Set<Promise<PackValidation>>();
  private readonly root: string;
  constructor(private readonly adapter: PackWorkflowAdapter) { this.root = join(adapter.dataDir, "pack-reviews"); }
  private serialize<T>(fn: () => Promise<T>): Promise<T> {
    if (this.closing) return Promise.reject(new ApiFault("unavailable", "Pack workflow is closing"));
    const result = this.operation.then(fn, fn); this.operation = result.catch(() => undefined); return result;
  }
  private async persist() { await durableWrite(join(this.root, "ledger.json"), JSON.stringify(this.ledger)); this.adapter.notify(); }
  private blob(sha256: string) { if (!/^[a-f0-9]{64}$/.test(sha256)) throw invalid("Invalid archive digest"); return join(this.root, "archives", `${sha256}.zip`); }
  async open() {
    await mkdir(join(this.root, "archives"), { recursive: true, mode: 0o700 });
    try {
      const saved = JSON.parse(await readFile(join(this.root, "ledger.json"), "utf8")) as Ledger;
      if (saved.version !== 1 || !Array.isArray(saved.proposals) || !record(saved.receipts)) throw invalid("Invalid pack-review ledger");
      const ids = new Set<string>();
      for (const proposal of saved.proposals) {
        if (!record(proposal) || proposal.version !== 1 || typeof proposal.id !== "string" || ids.has(proposal.id) || typeof proposal.sessionId !== "string" || typeof proposal.agentId !== "string" || !/^[a-f0-9]{64}$/.test(proposal.sha256) || !Number.isSafeInteger(proposal.size) || proposal.size < 0 || typeof proposal.activate !== "boolean" || !Array.isArray(proposal.extensions) || !proposal.extensions.every(extension => typeof extension === "string") || !["pending", "approved", "declined", "applying", "applied", "failed", "cancelled"].includes(proposal.status) || typeof proposal.createdAt !== "string" || !Number.isFinite(Date.parse(proposal.createdAt))) throw invalid("Invalid persisted pack proposal");
        const validation = proposal.validation;
        if (!record(validation) || validation.version !== 1 || validation.sha256 !== proposal.sha256 || validation.size !== proposal.size || JSON.stringify(validation.manifest) !== JSON.stringify(proposal.manifest) || validation.static?.status !== "passed" || !["not-run", "passed"].includes(validation.runtime?.status)) throw invalid("Pack-review evidence does not match the immutable proposal");
        if (proposal.replaces !== undefined &&
          (!record(proposal.replaces) || Object.keys(proposal.replaces).sort().join(",") !== "archiveSha256,version" ||
            typeof proposal.replaces.version !== "string" || !validVersion(proposal.replaces.version) ||
            typeof proposal.replaces.archiveSha256 !== "string" || !/^[a-f0-9]{64}$/.test(proposal.replaces.archiveSha256) ||
            !validVersion(proposal.manifest?.version) || !gt(proposal.manifest.version, proposal.replaces.version)))
          throw invalid("Invalid persisted pack replacement baseline");
        ids.add(proposal.id);
      }
      if (!Object.values(saved.receipts).every(id => typeof id === "string" && ids.has(id))) throw invalid("Invalid persisted pack-review receipt");
      this.ledger = saved;
    } catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
    await this.repairReviews();
    for (const p of this.ledger.proposals) if (p.status === "approved" || p.status === "applying") await this.apply(p);
    return this;
  }
  async close() {
    this.closing = true;
    await Promise.allSettled([this.operation, ...this.validations]);
  }
  /** Retry missing conversation receipts after recovery quarantine clears, without changing proposal targets/status. */
  repairReviews(): Promise<void> {
    return this.serialize(async () => {
      for (const p of this.ledger.proposals) {
        try { await this.adapter.appendReview(p, p.id, `pack-review:${p.id}`); }
        catch (error) {
          if (!(error instanceof ApiFault) || !["not_found", "unavailable"].includes(error.code)) throw error;
          console.warn(`[pack-review ${p.id}] Receipt repair deferred (${error.code}): ${error.message}`);
        }
      }
    });
  }
  /**
   * The shipped pack-authoring guide. Compiled binaries embed
   * `apps/fleet-backend/prompts/` with a `--asset` staging dir (see
   * build-fleet-bun.mjs, marker `fleet-prompts/`); checkout installs read the
   * same canonical file from disk. Never duplicate the guide text in source.
   */
  private async shippedGuide(): Promise<string> {
    const embedded = embeddedBundle(embeddedFiles(), "fleet-prompts/")?.files["prompts/pack-authoring.md"];
    if (embedded) return Buffer.from(await embedded.arrayBuffer()).toString("utf8");
    try { return await readFile(join(this.adapter.codeDir, "prompts/pack-authoring.md"), "utf8"); }
    catch (error) {
      throw new ApiFault("unavailable", `The pack SDK guide (prompts/pack-authoring.md) is not available in this install: neither embedded in the binary nor on disk at ${join(this.adapter.codeDir, "prompts/pack-authoring.md")}. (${message(error)})`);
    }
  }

  private async collectInstalledPack(pack: FleetPackManifest & { archiveSha256?: string; active?: boolean }) {
    const packageDirectory = join(this.adapter.dataDir, "packs", pack.id);
    let editableSourceDirectory: string | null = null;
    let editableSourceDiagnostic: string | undefined;
    if (packageDirectory) {
      const directory = join(packageDirectory, "assets/fleet-source");
      try {
        const sourceManifest = JSON.parse(await readFile(join(directory, "fleet-pack.json"), "utf8"));
        if (sourceManifest?.id === pack.id && sourceManifest?.version === pack.version) editableSourceDirectory = directory;
        else editableSourceDiagnostic = "Editable source manifest does not match the installed pack";
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") editableSourceDiagnostic = message(error);
      }
    }
    return {
      id: pack.id,
      version: pack.version,
      archiveSha256: pack.archiveSha256 ?? null,
      builtIn: false,
      packageDirectory,
      editableSourceDirectory,
      ...(editableSourceDiagnostic ? { editableSourceDiagnostic } : {}),
      components: {
        extensions: pack.components.extensions.map(component => component.id),
        tools: pack.components.tools.map(component => component.id),
        jobs: pack.components.jobs.map(component => component.id),
        ui: pack.components.ui.map(component => component.id),
        triggers: pack.components.triggers.map(component => component.id),
      },
    };
  }
  private async installedPacks(): Promise<InstalledPackSummary[]> {
    return Promise.all(this.adapter.packs.list().map(pack => this.collectInstalledPack(pack)));
  }
  /** The dynamic guide() header: source paths, host versions, installed packs and upgrade policy. */
  private async guideHeader(installed: InstalledPackSummary[]): Promise<string> {
    const browserContract = resolve(this.adapter.codeDir, "../fleet-sdk/src/packs.ts");
    const agentContract = resolve(this.adapter.codeDir, "../fleet-sdk/src/node/agent-runtime.ts");
    const checkoutOnly = " (checkout installs only; a compiled binary has no backend/SDK source tree)";
    return `Fleet backend source: ${this.adapter.codeDir}${checkoutOnly}\nSDK source: ${resolve(this.adapter.codeDir, "../fleet-sdk/src")}${checkoutOnly}\nAgent orchestration: ${agentContract}${checkoutOnly} (startSubagent, waitForSubagent). Persistent visible agents: PackSession.ensureAgent + conversation.submit. Independent sessions: host.sessions.start with replay-stable keys. PackSession.harness exposes the public pi-durable Harness/Conversation APIs; a private helper in Fleet jobs.ts is NOT the only way to delegate. Read the orchestration cookbook below before claiming a capability is unavailable.\nBrowser pack contract: ${browserContract}${checkoutOnly} (PackUiModule). Web UI panels use manifest components.ui + runtime.uiEntry and browser custom elements, NOT PackHost methods. TUI does not execute browser modules.\nHost compatibility: ${JSON.stringify(this.adapter.versions)}\nInstalled packs (authoritative): ${installedPacksJson(installed)}\npackageDirectory contains the installed runtime; editableSourceDirectory contains its original authoring files when supplied. Both are read-only references. Copy the complete package into your workspace, then overlay the editable source files onto that workspace copy. Keep its root assets for rebuilding. Never edit, delete or write into an installed package directory. Pack component ownership is listed above.\n\nTo update an installed pack, retain its pack ID, increase its semver version, make the requested changes in your workspace copy, and package the complete pack as a ZIP. Validate it and submit it through request_pack_install; Fleet captures the installed version and archive hash in the proposal. Never approve your own proposal or install, replace or activate a candidate on a live/user core. Isolated disposable-core tests are permitted before review; they are not approval to modify a live installation. An operator must approve the exact candidate archive SHA256 for the live core. A changed installed baseline requires a fresh proposal.`;
  }
  /** Full guide: dynamic header plus the shipped markdown (HTTP default, backwards compatible). */
  async guide(): Promise<string> {
    return `${await this.guideHeader(await this.installedPacks())}\n\n${await this.shippedGuide()}`;
  }
  /** #206: compact index of the named guide sections plus a compact dynamic-header summary. */
  async guideIndex(): Promise<string> {
    const sections = await this.guideSections();
    const packs = (await this.installedPacks()).map(pack => `${pack.id}@${pack.version} ${pack.packageDirectory} [${Object.values(pack.components ?? {}).flat().join(", ") || "no components"}]`).join("; ") || "none";
    const lines = [
      `Fleet pack SDK guide index (${sections.length} sections). Full details, examples and code live inside each section; fetch one with pack_authoring_guide(section: "<id>") or GET pack-authoring-guide?section=<id>. No argument returns this index only.`,
      `Backend source: ${this.adapter.codeDir} (checkout installs only). Host compatibility: ${JSON.stringify(this.adapter.versions)}.`,
      `Installed packs (authoritative): ${packs}. Upgrade policy: never approve your own proposal; an operator must approve the exact candidate archive SHA256 for the live core. Full policy is in the "header-dynamic" section.`,
      "",
      ...sections.map(section => `- ${section.id}: ${section.heading ? `${section.heading} — ` : ""}${section.purpose}`),
    ];
    return lines.join("\n");
  }
  /** Parse the shipped guide into named sections (parsed at runtime, never duplicated in source). */
  private async guideSections(): Promise<GuideSection[]> {
    return splitGuideSections(await this.shippedGuide());
  }
  /** #206: one named guide section; `header-dynamic` is the full dynamic guide() header. */
  async guideSection(id: string): Promise<string> {
    if (id === "header-dynamic") {
      return `${await this.guideHeader(await this.installedPacks())}\n`;
    }
    const sections = await this.guideSections();
    const section = sections.find(candidate => candidate.id === id);
    if (!section) throw invalid(`Unknown pack guide section "${id}". Valid ids: ${["header-dynamic", ...sections.map(candidate => candidate.id)].join(", ")}`);
    return section.text;
  }
  list(target?: PackTarget): PackProposal[] { return structuredClone(this.ledger.proposals.filter(p => !target || p.sessionId === target.sessionId && p.agentId === target.agentId)); }
  get(id: string, target?: PackTarget): PackProposal {
    const p = this.ledger.proposals.find(p => p.id === id && (!target || p.sessionId === target.sessionId && p.agentId === target.agentId));
    if (!p) throw notFound("Pack proposal not found"); return structuredClone(p);
  }
  private async source(path: string, target: PackTarget) {
    if (typeof path !== "string" || !path || path.includes("\0")) throw invalid("A workspace ZIP path is required");
    const { cwd } = await this.adapter.resolveAgent(target);
    const root = await realpath(cwd), rel = relative(root, isAbsolute(path) ? resolve(path) : resolve(root, path));
    if (!rel || rel.startsWith(`..${sep}`) || rel === ".." || isAbsolute(rel) || isPrivatePackPath(rel)) throw invalid("Pack archive must be a regular ZIP inside the target agent workspace");
    // On Linux each component is opened relative to a held directory descriptor.
    // Other platforms reject links component-by-component, without claiming Linux's rename-race guarantee.
    const handles: FileHandle[] = [];
    try {
      let directory = await open(root, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW);
      handles.push(directory);
      const parts = rel.split(sep);
      for (let n = 0; n < parts.length - 1; n++) {
        directory = await open(process.platform === "linux" ? `/proc/self/fd/${directory.fd}/${parts[n]}` : join(root, ...parts.slice(0, n + 1)), constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW);
        handles.push(directory);
      }
      const file = await open(process.platform === "linux" ? `/proc/self/fd/${directory.fd}/${parts.at(-1)}` : join(root, rel), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
      handles.push(file);
      const before = await file.stat();
      if (!before.isFile() || before.size > MAX_PACK_ARCHIVE) throw invalid("Invalid or oversized pack archive");
      const bytes = Buffer.alloc(before.size);
      let offset = 0;
      while (offset < bytes.length) {
        const result = await file.read(bytes, offset, bytes.length - offset, offset);
        if (!result.bytesRead) break;
        offset += result.bytesRead;
      }
      const extra = await file.read(Buffer.alloc(1), 0, 1, offset), after = await file.stat();
      if (extra.bytesRead || offset !== before.size || before.size !== after.size || before.mtimeMs !== after.mtimeMs || before.ctimeMs !== after.ctimeMs) throw invalid("Archive changed while reading");
      return bytes;
    } finally { for (const handle of handles.reverse()) await handle.close(); }
  }
  private async stage(bytes: Buffer) {
    await mkdir(join(this.root, "archives"), { recursive: true, mode: 0o700 });
    const path = this.blob(hash(bytes));
    try {
      if (hash(await readFile(path)) !== hash(bytes)) throw invalid("Staged archive digest mismatch");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      // Publish only fully synced bytes. A crash may leave an ignored temporary, never a partial final blob.
      await durableWrite(path, bytes, 0o444);
    }
    return path;
  }
  validate(path: string, target: PackTarget, runtime = true): Promise<PackValidation> {
    if (this.closing) return Promise.reject(new ApiFault("unavailable", "Pack workflow is closing"));
    const validation = this.validateCandidate(path, target, runtime);
    this.validations.add(validation);
    void validation.then(() => this.validations.delete(validation), () => this.validations.delete(validation));
    return validation;
  }
  private async validateCandidate(path: string, target: PackTarget, runtime: boolean): Promise<PackValidation> {
    if (typeof runtime !== "boolean") throw invalid("runtime must be a boolean");
    const bytes = await this.source(path, target); const result = inspectPack(bytes, this.adapter.versions);
    if (runtime && result.static.status === "passed") {
      await mkdir(this.root, { recursive: true, mode: 0o700 });
      const directory = await mkdtemp(join(this.root, "validation-"));
      try {
        const snapshot = join(directory, "candidate.zip");
        const file = await open(snapshot, "wx", 0o444);
        try { await file.writeFile(bytes); } finally { await file.close(); }
        result.runtime = await validatePackRuntime(snapshot, this.adapter.validationImage);
      } finally { await rm(directory, { recursive: true, force: true }); }
    }
    return result;
  }
  propose(input: PackProposalInput, target: PackTarget, receiptKey?: string): Promise<PackProposal> {
    return this.serialize(async () => {
      if (receiptKey && this.ledger.receipts[receiptKey]) { const p = this.get(this.ledger.receipts[receiptKey], target); await this.adapter.appendReview(p, p.id, `pack-review:${p.id}`); return p; }
      if (typeof input.activate !== "boolean" || (input.runtimeValidation !== undefined && typeof input.runtimeValidation !== "boolean") || !Array.isArray(input.extensions ?? []) || !(input.extensions ?? []).every(e => typeof e === "string")) throw invalid("Invalid pack proposal activation, runtime option or extensions");
      const bytes = await this.source(input.path, target);
      const validation = inspectPack(bytes, this.adapter.versions);
      if (validation.static.status !== "passed" || !validation.manifest) throw invalid(validation.static.errors.join("; "));
      if (validation.manifest.activation === "agent" && input.activate)
        throw invalid("Agent-scope packs activate per agent; propose with activate: false and select extensions in Extend");
      const extensions = [...new Set(input.extensions ?? [])];
      if (!input.activate && extensions.length) throw invalid("Optional selections require activation");
      if (extensions.some(id => !validation.manifest!.components.extensions.some(e => e.id === id))) throw invalid("Unknown optional extension selection");
      const path = await this.stage(bytes);
      if (input.runtimeValidation !== false) validation.runtime = await validatePackRuntime(path, this.adapter.validationImage);
      if (validation.runtime.status === "failed") throw invalid(`Runtime validation failed: ${validation.runtime.reason}`);
      const existing = this.adapter.packs.list().find(pack => pack.id === validation.manifest!.id);
      let replaces: PackProposal["replaces"];
      if (existing) {
        if (!validVersion(existing.version) || !validVersion(validation.manifest.version) || !gt(validation.manifest.version, existing.version))
          throw invalid("An installed pack update must have a higher semver version");
        if (typeof existing.archiveSha256 !== "string" || !/^[a-f0-9]{64}$/.test(existing.archiveSha256))
          throw invalid("Cannot update a pack with unknown installed archive bytes");
        replaces = { version: existing.version, archiveSha256: existing.archiveSha256 };
      }
      const p: PackProposal = { version: 1, id: randomUUID(), ...target, sha256: validation.sha256, size: bytes.length, manifest: validation.manifest, activate: input.activate, extensions, validation, ...(replaces ? { replaces } : {}), status: "pending", createdAt: new Date().toISOString() };
      this.ledger.proposals.push(p); if (receiptKey) this.ledger.receipts[receiptKey] = p.id;
      await this.persist();
      await this.adapter.appendReview(target, p.id, `pack-review:${p.id}`);
      return structuredClone(p);
    });
  }
  decide(id: string, decision: PackDecisionInput, target?: PackTarget): Promise<PackProposal> {
    return this.serialize(async () => {
      const copy = this.get(id, target), p = this.ledger.proposals.find(p => p.id === copy.id)!;
      if (typeof decision.approved !== "boolean" || (decision.note !== undefined && typeof decision.note !== "string")) throw invalid("Invalid operator decision");
      if (decision.approved && decision.sha256 !== p.sha256) throw invalid("Approval must specify the exact reviewed SHA256");
      if (p.status !== "pending") {
        if ((decision.approved && ["approved", "applying", "applied"].includes(p.status)) || (!decision.approved && p.status === "declined")) return structuredClone(p);
        throw invalid(`Proposal is already ${p.status}`);
      }
      p.decidedAt = new Date().toISOString(); p.note = decision.note?.slice(0, 4096); p.status = decision.approved ? "approved" : "declined";
      await this.persist();
      if (decision.approved) await this.apply(p);
      return structuredClone(p);
    });
  }
  cancel(id: string, target: PackTarget): Promise<PackProposal> {
    return this.serialize(async () => {
      const copy = this.get(id, target), p = this.ledger.proposals.find(p => p.id === copy.id)!;
      if (p.status === "cancelled") return structuredClone(p);
      if (p.status !== "pending") throw invalid("Only pending proposals can be cancelled");
      p.status = "cancelled"; p.decidedAt = new Date().toISOString(); await this.persist(); return structuredClone(p);
    });
  }
  private async apply(p: PackProposal) {
    try {
      p.status = "applying"; await this.persist();
      await this.adapter.resolveAgent(p);
      const bytes = await readFile(this.blob(p.sha256));
      if (hash(bytes) !== p.sha256 || bytes.length !== p.size) throw invalid("Reviewed archive changed; refusing installation");
      const current = inspectPack(bytes, this.adapter.versions);
      if (current.static.status !== "passed" || JSON.stringify(current.manifest) !== JSON.stringify(p.manifest)) throw invalid("Reviewed pack is no longer compatible or manifest changed");
      const installed = this.adapter.packs.list();
      for (const dependency of p.manifest.requires ?? []) {
        const found = installed.find(pack => pack.id === dependency);
        const versions = p.manifest.compatibility?.packVersions;
        if (!found || (versions?.[dependency] && !satisfies(found.version, versions[dependency]))) throw invalid(`Missing or incompatible dependency: ${dependency}`);
      }
      const existing = installed.find(pack => pack.id === p.manifest.id);
      const exactCandidate = existing?.archiveSha256 === p.sha256;
      if (p.replaces) {
        if (!this.adapter.packs.replace) throw invalid("Pack registry does not support reviewed replacement");
        if (!exactCandidate) {
          if (!existing || existing.version !== p.replaces.version || existing.archiveSha256 !== p.replaces.archiveSha256)
            throw invalid("Installed pack changed since this update was reviewed");
          await this.adapter.packs.replace(bytes, p.replaces.archiveSha256);
        }
      } else if (existing && !exactCandidate) throw invalid("Installed pack ID belongs to different or unverified bytes");
      else if (!existing) await this.adapter.packs.install(bytes);
      if (p.activate) {
        await this.adapter.packs.activate(p.manifest.id);
        await this.adapter.setAgentPack(p, p.manifest.id, p.extensions, `pack-apply:${p.id}`);
      }
      p.status = "applied"; delete p.error;
    } catch (error) { p.status = "failed"; p.error = message(error); }
    await this.persist();
  }
}
