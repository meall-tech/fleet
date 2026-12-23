import { completedReplyId } from "./completed-reply.js";
import { PI_DURABLE_VERSION } from "./pi-durable-version.js";
// #193: the device payload carries the Fleet release version alongside the
// durable version, so the hub, the Web UI and the TUI can render it.
import { FLEET_VERSION } from "./version.js";
import { SubagentTitle } from "../../fleet-sdk/src/node/agent-runtime.js";
import { AsyncLocalStorage } from "node:async_hooks";
import { SharedState } from "./shared-state.js";
import type { StateChange } from "../../fleet-sdk/src/app-state.js";
import type {
  AgentDetail,
  AgentExtensions,
  AgentRef,
  AgentSummary,
  CreateSessionBody,
  DeviceInfo,
  DeviceTree,
  DirListing,
  InboxItem,
  ModelInfo,
  Page,
  SendResult,
  SessionSummary,
  TaskNode,
  TaskOutcome,
  ThinkingLevel,
  UsageTotals,
  WhenBusy,
  WireEntry,
} from "../../fleet-sdk/src/api.js";
import {
  compactionFits,
  DEFAULT_COMPACTION,
  defaultCompaction,
  THINKING_LEVELS,
  type CompactionSettings,
} from "../../fleet-sdk/src/api.js";
import { lastAssistantText, messageText, toMarkdown, toTranscript } from "../../fleet-sdk/src/transcript.js";
import type { JobRun } from "../../fleet-sdk/src/jobs.js";
import { ApiFault, invalid, notFound } from "./errors.js";
import { DatabaseSync } from "node:sqlite";
import { mkdir, readdir, realpath, rename as renamePath, stat } from "node:fs/promises";
import { mkdirSync } from "node:fs";
import { lockFile } from "./locks.js";
import { installStoreBundle } from "./pack-bundle.js";
import { join, dirname, resolve } from "node:path";
import { homedir, hostname, platform } from "node:os";
import { randomUUID } from "node:crypto";
import { BACKGROUND_CONTEXT as ctx, withAbortSignal } from "@earendil-works/chord/context";
import { createModels, type MutableModels } from "@earendil-works/pi-ai/models";
import { builtinProviders } from "@earendil-works/pi-ai/providers/all";
import { registerBunOAuthFlows } from "@earendil-works/pi-ai/bun-oauth";
import { registerLazyBedrockProvider } from "@earendil-works/pi-ai/lazy-bedrock-provider";
import { curatedModels, defaultModelId } from "./model-catalog.js";
import { SqliteCredentialStore } from "./credential-store.js";
import { fauxModels, installFaux } from "./faux.js";
import {
  Harness,
  createRegistry,
  defineDoc,
  configure as configureAgent,
  type Registry,
  type ConversationDocToken,
  type SessionDocToken,
  type JsonObject,
  InboxDoc,
  LiveDoc,
  AgentDoc,
  type Conversation,
  type ConversationId,
  type ConversationRecord,
  type EntryId,
  type TaskId,
  type SubmissionId,
  type ModelRef,
  type ToolRegistration,
  type Extension,
  type Tx,
} from "@earendil-works/pi-durable";
import { CodingTools } from "@earendil-works/pi-durable/tools";
import { NodeExecutionEnv } from "@earendil-works/pi-durable/env/node";
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";
import { createCoreTools, Workspace, type SpawnSession } from "./core-tools.js";
import { createJobs, JobRuns, JOB_DEFS, resolveJobInput, type Jobs } from "./jobs.js";
import { observeJobRuns } from "./job-reconciliation.js";
import { JOB_RUNS_DOC } from "../../fleet-sdk/src/jobs.js";
import { PackRegistry } from "./packs.js";
import type { Context } from "@earendil-works/chord/context";
import { Router } from "express";
import type { FleetPackManifest } from "../../fleet-sdk/src/packs.js";
import type { ManagedAgent, ManagedAgentSpec, PackHost, PackRuntime, PackSession, PackSessionStartOptions, PackSessionStartResult } from "../../fleet-sdk/src/node/pack-host.js";
import { ManagedAgents, PackDrain, PackMembers, SessionPacks, validateContributionOwnership, type ContributionBundle, type PackOwnership } from "./pack-contributions.js";
import { AgentPolicy, reconcileAgentTools } from "./agent-policy.js";
import { Artifacts, ArtifactStore } from "./artifacts.js";
import { createArtifactTools } from "./artifact-tools.js";
import { PackWorkflow } from "./pack-workflow.js";
import { createPackAuthoringTools } from "./pack-authoring-tools.js";
import { OperatorInputs } from "./operator-inputs.js";
import type { OperatorInputSpec, OperatorInputRequest } from "../../fleet-sdk/src/operator-input.js";
import { PackReviewReceipts, appendPackReview } from "./pack-review.js";


// pi-ai's default OAuth and Bedrock loaders use variable file imports, which
// cannot resolve inside Bun's standalone filesystem. Register bundle-visible
// loaders before constructing providers in both backend-only and full binaries.
if (process.versions.bun) {
  registerBunOAuthFlows();
  registerLazyBedrockProvider();
}

/** The installed @earendil-works/pi-durable version, read from its package manifest (#123).
 *  #175: resolved via the shared helper (bundled static JSON import) so the compiled single
 *  binary does not depend on a node_modules tree on disk. */
export const DURABLE_VERSION = PI_DURABLE_VERSION;

/** Tools that create, update or delete: shell, files, App State, job runs, sessions and subagents. */
export const WRITE_TOOLS = new Set([
  "bash",
  "write",
  "edit",
  "update_state",
  "run_durable_job",
  "subagent",
  "start_session",
  "start_agent",
  "publish_artifact",
  "validate_pack",
  "request_pack_install",
]);

/** Upgrade saved selections before recovery, and historical selections whenever a conversation is forked. */
async function ensureCoreAgent(tx: Tx, id: ConversationId) {
  const agent = await tx.doc(AgentDoc, id);
  const selected = agent.extensions;
  const hadCoding = Array.isArray(selected)
    ? selected.includes(CodingTools.name)
    : !(selected?.remove ?? []).includes(CodingTools.name);
  const hadWorkspace = Array.isArray(selected)
    ? selected.includes("playground")
    : (selected?.add ?? []).includes("playground") && !(selected?.remove ?? []).includes("playground");
  const legacyWriters = [
    ...(hadCoding ? ["bash", "write", "edit"] : []),
    ...(hadWorkspace ? ["update_state", "run_durable_job", "subagent", "start_session"] : []),
  ];
  if (Array.isArray(selected)) {
    const next = selected.filter((name) => name !== "playground");
    if (!next.includes(CodingTools.name)) next.unshift(CodingTools.name);
    agent.extensions = next;
  } else if (selected) {
    agent.extensions = {
      add: [...new Set([...(selected.add ?? []).filter((name) => name !== "playground"), CodingTools.name])],
      remove: (selected.remove ?? []).filter((name) => name !== "playground" && name !== CodingTools.name),
    };
  }
  // Old read-only conversations may only exclude the original coding writers when Workspace was disabled.
  // Keep exact allowlists intact; extending them would grant intentionally excluded tools to job children.
  const tools = agent.tools;
  if (tools && !Array.isArray(tools) && legacyWriters.length > 0 && legacyWriters.every((name) => tools.remove.includes(name)))
    tools.remove = [...new Set([...tools.remove, ...WRITE_TOOLS])];
}

export type SessionRow = {
  id: string;
  name: string;
  cwd: string;
  dbPath: string;
  createdAt: number;
  model: string;
  provider: string;
};

type PreparedSessionCreate = { name: string; cwd: string; model: ModelRef; thinkingLevel: ThinkingLevel };
export interface StoreOptions {
  dataDir: string;
  startDirs: string[];
  name: string;
  provider: string;
  /** Directory containing packs/bundle.json and its archives; unset disables boot-time bundle installation. */
  packBundleDir?: string;
  /** Operator-explicit boot-time bundle refresh: replace differing installed pack bytes (#166). */
  packBundleRefresh?: boolean;
}

/** Agent documents a client may read or stream, by kind. */
/** apps/fleet-backend/src → the checkout root. */
const CODE_DIR = resolve(import.meta.dirname, "../../..");
const AGENT_DOCS = { [JOB_RUNS_DOC]: JobRuns, "demo.workspace": Workspace, "fleet.artifacts": Artifacts } as const;
export const AGENT_DOC_KINDS = Object.keys(AGENT_DOCS);
export const DEVICE_DOC_KINDS = ["app.shared-state"];
const PeerReceipts = defineDoc<{ items: Record<string, { input: string; id: number }> }>({
  kind: "fleet.peer-receipts", version: 1, scope: "conversation", history: "latest", fork: "initial",
  initial: () => ({ items: {} }), checkpointWhen: () => false,
});
const PackSelections = defineDoc<{ receipts: Record<string, boolean> }>({
  kind: "fleet.pack-selections", version: 1, scope: "conversation", history: "latest", fork: "initial", initial: () => ({ receipts: {} }), checkpointWhen: () => false,
});


type Opened = {
  row: SessionRow;
  harness: Harness;
  unlock: () => void;
  unsubscribe: () => void;
  jobs: Jobs;
  registry: Registry;
  extensions: Record<string, Extension>;
  packs: SessionPacks;
};
type Resolved = { row: SessionRow; h: Harness; c: Conversation };

const encodeCursor = (cursor: unknown) =>
  cursor === undefined ? undefined : Buffer.from(JSON.stringify(cursor)).toString("base64url");
const decodeCursor = (cursor?: string) => {
  if (!cursor) return undefined;
  try {
    return JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));
  } catch {
    throw invalid("Invalid cursor");
  }
};

const AgentCreation = defineDoc<{ createdAt: number }>({
  kind: "fleet.agent-creation", version: 1, scope: "conversation", history: "rewindable", fork: "initial",
  initial: () => ({ createdAt: 0 }), checkpointWhen: () => false,
});

export class Store {
  readonly models: MutableModels;
  readonly opened = new Map<string, Opened>();
  readonly errors = new Map<string, string>();
  readonly packs: PackRegistry;
  readonly packWorkflow: PackWorkflow;
  private artifactStores = new Map<string, ArtifactStore>();
  readonly catalog: DatabaseSync;
  readonly startedAt = Date.now();
  shared!: SharedState;
  uid!: string;
  modelList: ModelInfo[] = [];
  private runtimes = new Map<string, PackRuntime>();
  private sessionOperation = Promise.resolve();
  private services = new Map<string, Map<string, { harness: Harness; unlock: () => void; unsubscribe: () => void }>>();
  private serviceLoads = new Map<string, Promise<Harness>>();
  private drainingWork = new Map<string, WeakMap<Harness, { tasks: Set<TaskId>; submissions: Set<SubmissionId> }>>();
  private conversationHomes = new WeakMap<Conversation, Harness>();
  private packConstruction = new AsyncLocalStorage<string>();
  private packStartRequests = new Map<string, { spec: string; promise: Promise<PackSessionStartResult> }>();
  private packStarts = new Map<string, number>();
  /** Last recorded pack membership per successfully opened session; error caution is scoped through it (#166). */
  private sessionPackRefs = new Map<string, Set<string>>();
  /** Pack ids whose session()/ready() code failed while opening a session (#166). */
  private sessionErrorPacks = new Map<string, Set<string>>();
  private noteSessionPackError(sessionId: string, packId: string) {
    const packs = this.sessionErrorPacks.get(sessionId) ?? new Set<string>();
    packs.add(packId);
    this.sessionErrorPacks.set(sessionId, packs);
  }
  private running = false;
  private recoveryHeld = false;
  private closing = false;
  private drainScheduled = false;
  private unlockCatalog: () => void;
  private unlockShared?: () => void;
  private readonly credentials: SqliteCredentialStore;
  private readonly operatorInputs: OperatorInputs;
  private listeners = new Set<() => void>();
  /** Saved thresholds per session; null when the session uses the defaults for its model. */
  private compactions = new Map<string, Partial<CompactionSettings> | null>();
  /** Task labels never change once known: tool names of pi.tool tasks, job titles of job runs. */
  private taskLabels = new WeakMap<Harness, Map<number, { label?: string; callId?: string }>>();

  get catalogPath() {
    return join(this.options.dataDir, "catalog.sqlite");
  }
  get sharedStatePath() {
    return join(this.options.dataDir, "app-state.sqlite");
  }
  get sessionsDir() {
    return join(this.options.dataDir, "sessions");
  }
  get archiveDir() {
    return join(this.options.dataDir, "archive");
  }
  get name() {
    return this.options.name;
  }
  get startDirs() {
    return this.options.startDirs;
  }
  private constructor(readonly options: StoreOptions) {
    mkdirSync(options.dataDir, { recursive: true, mode: 0o700 });
    this.credentials = new SqliteCredentialStore(join(options.dataDir, "auth", "credentials.sqlite"));
    this.models = createModels({ credentials: this.credentials });
    for (const provider of builtinProviders()) this.models.setProvider(provider);
    if (options.provider === "faux") installFaux(this.models);
    this.packs = new PackRegistry(join(options.dataDir, "packs"), options.dataDir, this);
    this.unlockCatalog = lockFile(`${this.catalogPath}.lock`);
    this.operatorInputs = new OperatorInputs(join(options.dataDir, "operator-inputs.sqlite"));
    this.catalog = new DatabaseSync(this.catalogPath);
    this.catalog.exec(`PRAGMA journal_mode=WAL;
      CREATE TABLE IF NOT EXISTS sessions(id TEXT PRIMARY KEY,name TEXT NOT NULL,cwd TEXT NOT NULL,dbPath TEXT NOT NULL UNIQUE,createdAt INTEGER NOT NULL,model TEXT NOT NULL,provider TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS conversation_names(sessionId TEXT NOT NULL,conversationId INTEGER NOT NULL,name TEXT NOT NULL,PRIMARY KEY(sessionId,conversationId));
      CREATE TABLE IF NOT EXISTS meta(key TEXT PRIMARY KEY,value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS requests(key TEXT PRIMARY KEY,route TEXT NOT NULL,status INTEGER NOT NULL,body TEXT NOT NULL,createdAt INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS session_spawns(namespace TEXT NOT NULL,key TEXT NOT NULL,sessionId TEXT NOT NULL,PRIMARY KEY(namespace,key));
      CREATE TABLE IF NOT EXISTS pack_session_starts(packId TEXT NOT NULL,key TEXT NOT NULL,spec TEXT NOT NULL,sessionId TEXT,submissionId INTEGER,PRIMARY KEY(packId,key));
      CREATE TABLE IF NOT EXISTS session_compaction(sessionId TEXT PRIMARY KEY,settings TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS proactive_agents(sessionId TEXT NOT NULL,role TEXT NOT NULL,agentId INTEGER NOT NULL,PRIMARY KEY(sessionId,role));
      CREATE TABLE IF NOT EXISTS agent_archive(sessionId TEXT NOT NULL,agentId INTEGER NOT NULL,archivedAt INTEGER NOT NULL,PRIMARY KEY(sessionId,agentId));
      CREATE TABLE IF NOT EXISTS run_archive(sessionId TEXT NOT NULL,conversationId INTEGER NOT NULL,runId INTEGER NOT NULL,archivedAt INTEGER NOT NULL,PRIMARY KEY(sessionId,conversationId,runId));`);
    const spawnColumns = this.catalog.prepare("PRAGMA table_info(session_spawns)").all() as { name: string }[];
    if (!spawnColumns.some(({ name }) => name === "namespace")) {
      this.catalog.exec(`BEGIN;
        ALTER TABLE session_spawns RENAME TO session_spawns_legacy;
        CREATE TABLE session_spawns(namespace TEXT NOT NULL,key TEXT NOT NULL,sessionId TEXT NOT NULL,PRIMARY KEY(namespace,key));
        INSERT INTO session_spawns(namespace,key,sessionId) SELECT 'core',key,sessionId FROM session_spawns_legacy;
        DROP TABLE session_spawns_legacy;
        COMMIT;`);
    }
    const uid = this.catalog.prepare("SELECT value FROM meta WHERE key='device_uid'").get() as
      | { value: string }
      | undefined;
    this.uid = uid?.value ?? randomUUID();
    if (!uid) this.catalog.prepare("INSERT INTO meta(key,value) VALUES('device_uid',?)").run(this.uid);
    this.catalog.prepare("DELETE FROM requests WHERE createdAt < ?").run(Date.now() - 24 * 3600_000);
    this.packWorkflow = new PackWorkflow({
      dataDir: options.dataDir,
      codeDir: resolve(import.meta.dirname, ".."),
      versions: { sdk: 1, fleetApi: 1, piDurable: DURABLE_VERSION },
      validationImage: process.env.FLEET_PACK_VALIDATOR_IMAGE,
      packs: {
        list: () => [...this.packs.list()],
        install: (archive) => this.packs.install(archive),
        replace: (archive, expectedArchiveSha256) => this.packs.replace(archive, expectedArchiveSha256),
        activate: (id) => this.packs.activate(id),
      },
      resolveAgent: async (target) => {
        const { row, c } = await this.resolveAgent(target.sessionId, target.agentId);
        return { cwd: (await c.agent(ctx)).cwd ?? row.cwd };
      },
      setAgentPack: async (target, id, extensions, receiptKey) => {
        const { row, c } = await this.resolveAgent(target.sessionId, target.agentId);
        await this.selectPackExtensions(row, c, id, extensions, receiptKey);
      },
      appendReview: async (target, id, receiptKey) => {
        const { h, c } = await this.resolveAgent(target.sessionId, target.agentId);
        await appendPackReview(h, c.id, id, receiptKey, ctx);
      },
      notify: this.notify,
    });
  }

  static async open(options: StoreOptions) {
    const store = new Store({ ...options, dataDir: resolve(options.dataDir) });
    // Start dirs are where new sessions begin; create any that do not exist yet.
    await Promise.all(options.startDirs.map((dir) => mkdir(dir, { recursive: true }).catch(() => {})));
    await store.packs.open();
    try {
      // Core pack bundle: shipped archives install inactive, never auto-activated (#154).
      await installStoreBundle(store, store.options.packBundleRefresh);
      store.unlockShared = lockFile(`${store.sharedStatePath}.lock`);
      store.shared = await SharedState.open(store.sharedStatePath);
      store.shared.harness.observeCommits({ advance: () => store.notify(), end() {} });
      store.modelList = await store.loadModels();
      await store.packs.restore();
      const recovery = store.packs.recoveryProblems();
      store.recoveryHeld = recovery.length > 0;
      for (const row of store.list()) {
        if (store.recoveryHeld) {
          store.errors.set(row.id, `Recovery paused: ${recovery.join("; ")}`);
          continue;
        }
        try {
          await store.openAgent(row);
        } catch (e) {
          store.errors.set(row.id, String(e instanceof Error ? e.message : e));
        }
      }
      if (!(await store.shared.initialized()))
        await store.shared.initialize({ goal: "Explore durable agents", counter: 0, notes: [] });
      for (const { row } of store.opened.values()) {
        for (const [id, runtime] of store.runtimes)
          // One failing pack runtime degrades only itself; boot and other packs continue (#166).
          await store.packInitialization(id, async () => {
            try { await runtime.ready?.(store.packSession(id, row), ctx); }
            catch (e) {
              store.noteSessionPackError(row.id, id);
              store.packs.noteFailure(id, e instanceof Error ? e.message : String(e));
            }
          });
      }
      await store.packWorkflow.open();
      store.running = true;
      if (!store.recoveryHeld) {
        for (const { harness } of store.opened.values()) harness.resume();
        for (const services of store.services.values()) for (const { harness } of services.values()) harness.resume();
      }
      await store.packs.finishDraining();
      return store;
    } catch (e) {
      await store.close().catch(() => {});
      throw e;
    }
  }

  // ------------------------------------------------------------ change feed

  subscribe(fn: () => void) {
    this.listeners.add(fn);
    return () => void this.listeners.delete(fn);
  }
  notify = () => {
    for (const fn of this.listeners) fn();
    if (this.running && !this.closing && !this.drainScheduled) {
      this.drainScheduled = true;
      queueMicrotask(() => {
        this.drainScheduled = false;
        if (!this.closing) void this.packs.finishDraining().catch((error) => console.error("[pack drain]", String(error)));
      });
    }
  };

  // ------------------------------------------------------------ device

  deviceInfo(): DeviceInfo {
    return {
      uid: this.uid,
      name: this.name,
      hostname: hostname(),
      platform: `${platform()}-${process.arch} node ${process.version}`,
      apiVersion: 1,
      durableVersion: DURABLE_VERSION,
      fleetVersion: FLEET_VERSION,
      packSdkVersion: 1,
      startedAt: this.startedAt,
      startDirs: this.startDirs,
      models: this.modelList,
      defaultModel: this.defaultModel(),
      storage: { dataDir: this.options.dataDir, catalogPath: this.catalogPath, appStatePath: this.sharedStatePath },
      codeDir: CODE_DIR,
      capabilities: ["events", "docs", "jobs", "packs", "artifacts", "pack-authoring", "continue", "max-turns", "parked-tools", "nested-tools", "operator-input"],
      jobs: [...new Map([...JOB_DEFS, ...[...this.opened.values()].flatMap(({ jobs }) => jobs.defs)].map((def) => [def.id, def])).values()],
      packs: [...this.packs.list()],
    };
  }

  private defaultModel() {
    if (this.options.provider === "faux") return fauxModels[0].id;
    if (this.options.provider === "openrouter" && this.models.getModel("openrouter", defaultModelId)) return defaultModelId;
    const first = this.models.getProvider(this.options.provider)?.getModels()[0];
    return first?.id ?? "";
  }

  private async loadModels(): Promise<ModelInfo[]> {
    const faux =
      this.options.provider === "faux"
        ? fauxModels.map((m) => ({
            id: m.id,
            provider: "faux",
            name: m.name,
            tier: "T",
            icon: "lab.png",
            contextWindow: 128000,
            reasoning: false,
            cost: { input: 0, output: 0 },
          }))
        : [];
    const available = await this.models.getAvailable(undefined, { signal: AbortSignal.timeout(10000) });
    return [
      ...faux,
      ...available
        .filter((m) => m.provider !== "faux")
        .map((m) => {
        const curated = m.provider === "openrouter" ? curatedModels.find((c) => c.id === m.id) : undefined;
        return {
          id: m.id,
          provider: m.provider,
          name: curated?.name ?? m.name,
          tier: curated?.tier ?? (m.provider === "openai-codex" ? "Codex" : "T"),
          icon: curated?.icon ?? (m.provider === "openai-codex" ? "openai.png" : "lab.png"),
          contextWindow: m.contextWindow,
          reasoning: m.reasoning,
          cost: { input: m.cost.input, output: m.cost.output },
        };
      }),
    ];
  }

  routedModel(model?: ModelRef): ModelRef {
    if (model) {
      const known =
        model.provider === "faux"
          ? this.options.provider === "faux" && fauxModels.some((m) => m.id === model.modelId)
          : !!this.models.getModel(model.provider, model.modelId);
      if (known) return { provider: model.provider, modelId: model.modelId };
    }
    return { provider: this.options.provider, modelId: this.defaultModel() };
  }

  validateModel(model: unknown): ModelRef {
    const m = model as ModelRef | undefined;
    if (!m || typeof m.provider !== "string" || typeof m.modelId !== "string")
      throw invalid("model must be { provider, modelId }");
    const known =
      m.provider === "faux"
        ? this.options.provider === "faux" && fauxModels.some((f) => f.id === m.modelId)
        : !!this.models.getModel(m.provider, m.modelId);
    if (!known) throw invalid(`Unknown model ${m.provider}/${m.modelId}. Choose one from GET /v1/device models`);
    return { provider: m.provider, modelId: m.modelId };
  }

  // ------------------------------------------------------------ directories

  async directories(): Promise<DirListing> {
    const dirs: { name: string; path: string }[] = [];
    for (const root of this.startDirs) {
      try {
        dirs.push({ name: root, path: await realpath(root) });
      } catch {}
    }
    return { path: "", dirs };
  }

  async browse(path: string): Promise<DirListing> {
    if (!path) return this.directories();
    const expanded = path === "~" ? homedir() : path.startsWith("~/") ? join(homedir(), path.slice(2)) : path;
    let real: string;
    try {
      real = await realpath(resolve(expanded));
      if (!(await stat(real)).isDirectory()) throw Error();
    } catch {
      throw notFound(`Not a directory on ${this.name}: ${path}`);
    }
    const dirs: { name: string; path: string }[] = [];
    try {
      for (const entry of await readdir(real, { withFileTypes: true })) {
        if (!entry.isDirectory() || entry.name.startsWith(".") || entry.name === "node_modules") continue;
        dirs.push({ name: entry.name, path: join(real, entry.name) });
      }
    } catch (e) {
      throw new ApiFault("unavailable", `Cannot list ${real}: ${(e as Error).message}`);
    }
    dirs.sort((a, b) => a.name.localeCompare(b.name));
    return { path: real, parent: dirname(real) !== real ? dirname(real) : undefined, dirs: dirs.slice(0, 500) };
  }

  // ------------------------------------------------------------ sessions

  list(): SessionRow[] {
    return this.catalog.prepare("SELECT * FROM sessions ORDER BY createdAt DESC").all() as SessionRow[];
  }

  row(id: string): SessionRow {
    const row = this.catalog.prepare("SELECT * FROM sessions WHERE id=?").get(id) as SessionRow | undefined;
    if (!row) throw notFound(`No session ${id}`);
    return row;
  }

  /** A session by UUID or unique case-insensitive name. */
  resolveSession(ref: string): SessionRow {
    const byId = this.catalog.prepare("SELECT * FROM sessions WHERE id=?").get(ref) as SessionRow | undefined;
    if (byId) return byId;
    const matches = this.catalog
      .prepare("SELECT * FROM sessions WHERE lower(name)=lower(?)")
      .all(ref) as SessionRow[];
    if (matches.length === 1) return matches[0];
    if (matches.length > 1)
      throw new ApiFault("ambiguous", `${matches.length} sessions are named "${ref}"; use the session id`);
    throw notFound(`No session "${ref}" on ${this.name}`);
  }

  /** An explicit activation releases a persisted recovery hold only after every definition is available. */
  async recoverPackSessions() {
    if (!this.running || !this.recoveryHeld) return;
    const problems = this.packs.recoveryProblems();
    if (problems.length) {
      for (const row of this.list()) this.errors.set(row.id, `Recovery paused: ${problems.join("; ")}`);
      this.notify();
      return;
    }
    try {
      for (const row of this.list()) await this.openAgent(row);
    } catch (error) {
      for (const row of this.list()) this.errors.set(row.id, `Recovery paused: ${error instanceof Error ? error.message : String(error)}`);
      this.notify();
      throw error;
    }
    // Pack runtime ready() failures stay isolated to their pack and never hold recovery (#166).
    for (const { row } of this.opened.values())
      for (const [id, runtime] of this.runtimes)
        await this.packInitialization(id, async () => {
          try { await runtime.ready?.(this.packSession(id, row), ctx); }
          catch (error) {
            this.noteSessionPackError(row.id, id);
            this.packs.noteFailure(id, error instanceof Error ? error.message : String(error));
          }
        });
    this.recoveryHeld = false;
    for (const { row, harness } of this.opened.values()) {
      this.errors.delete(row.id);
      harness.resume();
    }
    for (const services of this.services.values()) for (const { harness } of services.values()) harness.resume();
    this.notify();
  }

  harness(row: SessionRow) {
    if (this.recoveryHeld) throw new ApiFault("unavailable", this.errors.get(row.id) ?? "Session recovery is paused pending explicit pack activation");
    const h = this.opened.get(row.id)?.harness;
    if (!h) throw new ApiFault("unavailable", this.errors.get(row.id) ?? `Session ${row.name} is unavailable`);
    return h;
  }
  createPackHost(manifest: FleetPackManifest, packDir: string, router = Router(), recoveryRouter = Router()): PackHost {
    const id = manifest.id;
    const dataDir = join(this.options.dataDir, "pack-data", id);
    mkdirSync(dataDir, { recursive: true, mode: 0o700 });
    return {
      sdkVersion: 1, manifest, packDir, dataDir, legacyDataDir: this.options.dataDir, router, recoveryRouter,
      provider: this.options.provider,
      sessions: {
        list: () => Promise.all(this.list().map((row) => this.sessionSummary(row))),
        resolve: async (ref) => this.packSession(id, this.resolveSession(ref)),
        start: (input, context) => this.startPackSession(id, input, context),
      },
      models: { catalog: this.models, resolve: (preferred) => this.routedModel(preferred) },
      credentials: { read: async (provider, context) => {
        context.abortSignal?.throwIfAborted();
        const declared = manifest.access?.some((access) => access.kind === "credentials" && (!access.targets?.length || access.targets.includes(provider)));
        if (!declared) throw invalid(`Pack ${id} did not declare credential access for ${provider}`);
        const credential = await this.credentials.read(provider);
        const value = credential?.type === "oauth" ? credential.access : credential?.key;
        return typeof value === "string" && value ? value : undefined;
      } },
      durable: { open: (key, options, context) => this.openPackService(id, key, dataDir, options, context) },
      events: { notify: this.notify, subscribe: (listener) => this.subscribe(listener) },
      artifacts: { publish: (input, context) => this.publishArtifact(input, context) },
      inputs: { ask: (spec, context) => this.askOperatorInput(spec, context) },
    };
  }
  operatorInputsFor(sessionId: string): OperatorInputRequest[] {
    return this.operatorInputs.list(sessionId, true);
  }
  replyOperatorInput(sessionId: string, id: string, value: unknown) {
    this.operatorInputs.reply(sessionId, id, value);
  }
  cancelOperatorInput(sessionId: string, id: string) {
    this.operatorInputs.cancel(sessionId, id);
  }
  private async askOperatorInput(spec: OperatorInputSpec, context: Context): Promise<string> {
    context.abortSignal?.throwIfAborted();
    const { row, c } = await this.resolveAgent(spec.sessionId, spec.agentId);
    if (row.id !== spec.sessionId || String(c.id) !== spec.agentId) throw invalid("Operator input agent does not belong to session");
    return this.operatorInputs.ask(spec, context);
  }
  private async prepareSessionCreate(body: CreateSessionBody): Promise<PreparedSessionCreate> {
    if (typeof body?.name !== "string") throw invalid("name is required");
    if (typeof body.cwd !== "string" || !body.cwd.trim()) throw invalid("cwd is required");
    const path = body.cwd.trim();
    const expanded = path === "~" ? homedir() : path.startsWith("~/") ? join(homedir(), path.slice(2)) : path;
    let cwd: string;
    try {
      cwd = await realpath(resolve(this.startDirs[0] ?? homedir(), expanded));
      if (!(await stat(cwd)).isDirectory()) throw Error();
    } catch {
      throw invalid(`cwd must be an existing folder on ${this.name}`);
    }
    const model = this.validateModel(body.model);
    if (body.thinkingLevel !== undefined && !THINKING_LEVELS.includes(body.thinkingLevel))
      throw invalid("Invalid thinking level");
    return {
      name: body.name.trim().slice(0, 100) || "Untitled session",
      cwd,
      model,
      thinkingLevel: body.thinkingLevel ?? "low",
    };
  }

  private async startPackSession(packId: string, input: PackSessionStartOptions, context: Context): Promise<PackSessionStartResult> {
    context.abortSignal?.throwIfAborted();
    if (!input || typeof input.key !== "string" || !input.key || input.key.length > 96 || input.key.includes("\0"))
      throw invalid("key must contain 1–96 characters without NUL");
    if (input.prompt !== undefined &&
      (typeof input.prompt !== "string" || input.prompt.length > 100_000 || !input.prompt.trim()))
      throw invalid("prompt must be a non-empty message under 100,000 characters");
    if (this.closing) throw new ApiFault("unavailable", "Fleet is shutting down");
    const spec = JSON.stringify({
      name: input.name,
      cwd: input.cwd,
      model: input.model ?? null,
      thinkingLevel: input.thinkingLevel ?? null,
      prompt: input.prompt,
    });
    const requestKey = JSON.stringify([packId, input.key]);
    const pending = this.packStartRequests.get(requestKey);
    if (pending) {
      if (pending.spec !== spec) throw new ApiFault("conflict", `Pack session key ${input.key} was already used with a different request`);
      return pending.promise;
    }
    const promise = this.startPackSessionNow(packId, input, spec, context).finally(() => {
      if (this.packStartRequests.get(requestKey)?.promise === promise) this.packStartRequests.delete(requestKey);
    });
    this.packStartRequests.set(requestKey, { spec, promise });
    return promise;
  }

  private async startPackSessionNow(
    packId: string,
    input: PackSessionStartOptions,
    spec: string,
    context: Context,
  ): Promise<PackSessionStartResult> {
    context.abortSignal?.throwIfAborted();
    if (this.recoveryHeld) throw new ApiFault("unavailable", "Session recovery is paused pending explicit pack activation");
    const namespace = `pack:${packId}`;
    const saved = this.catalog.prepare("SELECT spec,sessionId,submissionId FROM pack_session_starts WHERE packId=? AND key=?")
      .get(packId, input.key) as { spec: string; sessionId: string | null; submissionId: number | null } | undefined;
    if (saved && saved.spec !== spec)
      throw new ApiFault("conflict", `Pack session key ${input.key} was already used with a different request`);
    const spawned = this.catalog.prepare("SELECT sessionId FROM session_spawns WHERE namespace=? AND key=?")
      .get(namespace, input.key) as { sessionId: string } | undefined;
    if (!saved && spawned)
      throw new ApiFault("unavailable", `Pack session ${input.key} has an incomplete start record`);
    if (saved?.sessionId && spawned && saved.sessionId !== spawned.sessionId)
      throw new ApiFault("unavailable", `Pack session ${input.key} has inconsistent persisted identity`);
    const sessionId = saved?.sessionId ?? spawned?.sessionId;
    if (sessionId) {
      const row = this.catalog.prepare("SELECT * FROM sessions WHERE id=?").get(sessionId) as SessionRow | undefined;
      if (!row) throw new ApiFault("unavailable", `Pack session ${input.key} was archived; refusing to recreate it`);
      if (saved && !saved.sessionId)
        this.catalog.prepare("UPDATE pack_session_starts SET sessionId=? WHERE packId=? AND key=?").run(sessionId, packId, input.key);
      const session = await this.sessionSummary(row);
      if (!input.prompt) return { session, ...(saved?.submissionId !== null && saved?.submissionId !== undefined ? { submissionId: saved.submissionId } : {}) };

      const requestId = `${input.key}:prompt`;
      const { h, c } = await this.resolveAgent(row.id, "main");
      context.abortSignal?.throwIfAborted();
      const prior = await h.commit((tx) => tx.submissionByRequest(c.id, requestId), ctx);
      if (prior) {
        const submissionId = prior.id as number;
        this.savePackStartResult(packId, input.key, sessionId, submissionId);
        return { session, submissionId };
      }
      const release = this.admitPackStart(packId);
      try {
        context.abortSignal?.throwIfAborted();
        const submission = await this.send(c, { content: input.prompt, requestId });
        const submissionId = submission.id as number;
        this.savePackStartResult(packId, input.key, sessionId, submissionId);
        return { session, submissionId };
      } finally {
        release();
      }
    }

    const release = this.admitPackStart(packId);
    try {
      context.abortSignal?.throwIfAborted();
      const prepared = await this.prepareSessionCreate({
        name: input.name, cwd: input.cwd, model: input.model ?? this.routedModel(), thinkingLevel: input.thinkingLevel,
      });
      context.abortSignal?.throwIfAborted();
      if (!saved) {
        this.catalog.prepare("INSERT INTO pack_session_starts(packId,key,spec,sessionId,submissionId) VALUES(?,?,?,NULL,NULL)")
          .run(packId, input.key, spec);
      }
      const current = this.catalog.prepare("SELECT spec FROM pack_session_starts WHERE packId=? AND key=?")
        .get(packId, input.key) as { spec: string } | undefined;
      if (!current || current.spec !== spec)
        throw new ApiFault("conflict", `Pack session key ${input.key} was already used with a different request`);
      const result = await this.spawnSessionInNamespace({
        key: input.key,
        name: prepared.name,
        cwd: prepared.cwd,
        model: prepared.model,
        thinkingLevel: prepared.thinkingLevel,
        prompt: input.prompt,
      }, namespace, prepared);
      this.savePackStartResult(packId, input.key, result.session.id, result.submissionId);
      return result;
    } finally {
      release();
    }
  }

  private savePackStartResult(packId: string, key: string, sessionId: string, submissionId?: number) {
    this.catalog.prepare(
      "UPDATE pack_session_starts SET sessionId=COALESCE(sessionId,?),submissionId=COALESCE(submissionId,?) WHERE packId=? AND key=?",
    ).run(sessionId, submissionId ?? null, packId, key);
  }

  private admitPackStart(packId: string) {
    if (this.closing) throw new ApiFault("unavailable", "Fleet is shutting down");
    if (this.recoveryHeld) throw new ApiFault("unavailable", "Session recovery is paused pending explicit pack activation");
    if (this.packConstruction.getStore() !== undefined)
      throw invalid(`Pack ${packId} cannot start sessions while its runtime is being initialized`);
    if (this.drainingWork.has(packId))
      throw new ApiFault("conflict", `Pack ${packId} is draining and cannot start sessions`);
    const pack = this.packs.list().find((item) => item.id === packId);
    if (!pack) throw notFound(`Pack ${packId} is not installed`);
    if (pack.lifecycle === "draining") throw new ApiFault("conflict", `Pack ${packId} is draining and cannot start sessions`);
    if (pack.lifecycle !== "active") throw invalid(`Pack ${packId} is not accepting new sessions`);
    this.packStarts.set(packId, (this.packStarts.get(packId) ?? 0) + 1);
    let released = false;
    return () => {
      if (released) return;
      released = true;
      const count = (this.packStarts.get(packId) ?? 1) - 1;
      if (count > 0) this.packStarts.set(packId, count);
      else this.packStarts.delete(packId);
      this.notify();
    };
  }

  /** Block recursive host session starts while pack contributions or ready hooks are initializing. */
  private async packInitialization<T>(packId: string, work: () => Promise<T>): Promise<T> {
    return this.packConstruction.run(packId, work);
  }

  private packSession(packId: string, row: SessionRow): PackSession {
    const store = this;
    return {
      id: row.id, cwd: row.cwd,
      get harness() {
        const harness = store.opened.get(row.id)?.harness;
        if (!harness) throw new ApiFault("unavailable", `Session ${row.name} is not constructed`);
        return harness;
      },
      findAgent: (key, context) => store.findManagedAgent(packId, row, key, context),
      ensureAgent: (spec, context) => store.ensureManagedAgent(packId, row, spec, context),
      configureAgent: async (key, change, context) => {
        const managed = await store.findManagedAgent(packId, row, key, context);
        if (!managed) throw notFound(`Managed agent ${key} not found`);
        await managed.conversation.commit(async (tx) => {
          await configureAgent(tx, managed.conversation.id, change);
          await ensureCoreAgent(tx, managed.conversation.id);
          await reconcileAgentTools(tx, managed.conversation.id, store.writerNames(store.opened.get(row.id)!.packs));
        }, context);
        store.notify();
      },
      renameAgent: async (key, name) => {
        const managed = await store.findManagedAgent(packId, row, key, ctx);
        if (!managed) throw notFound(`Managed agent ${key} not found`);
        store.setAgentName(row, managed.conversation.id as number, name);
        store.notify();
      },
    };
  }

  private async findManagedAgent(packId: string, row: SessionRow, key: string, context: Context): Promise<ManagedAgent | undefined> {
    const harness = this.opened.get(row.id)?.harness;
    if (!harness) throw new ApiFault("unavailable", `Session ${row.name} is unavailable`);
    const item = (await harness.snapshot(ManagedAgents, context))?.items[JSON.stringify([packId, key])];
    if (!item) return undefined;
    const conversation = await harness.conversation(item.agentId as ConversationId, context);
    if (!conversation) throw new ApiFault("unavailable", `Managed agent ${key} is missing; preserving its identity`);
    this.conversationHomes.set(conversation, harness);
    return { conversation, summary: await this.agentSummary(row, conversation) };
  }

  private async ensureManagedAgent(packId: string, row: SessionRow, spec: ManagedAgentSpec, context: Context): Promise<ManagedAgent> {
    if (!spec.key || spec.policy.derivedAgent !== "detach") throw invalid("Invalid managed agent identity or policy");
    const opened = this.opened.get(row.id);
    if (!opened) throw new ApiFault("unavailable", `Session ${row.name} is unavailable`);
    const required = spec.policy.requiredExtensions ?? [];
    for (const name of required) {
      if (!opened.packs.bundles.get(packId)?.extensions.some((member) => member.extension.name === name))
        throw invalid(`Managed extension ${name} is not owned by ${packId}`);
    }
    const id = await opened.harness.commit(async (tx) => {
      const doc = await tx.doc(ManagedAgents);
      const key = JSON.stringify([packId, spec.key]);
      const previous = doc.items[key];
      if (previous) {
        const state = await tx.doc(AgentDoc, previous.agentId as ConversationId);
        const formerlyRequired = new Set(previous.policy.requiredExtensions ?? []);
        if (Array.isArray(state.extensions)) state.extensions = [...state.extensions.filter((name) => !formerlyRequired.has(name)), ...required];
        else state.extensions = {
          add: [...(state.extensions?.add ?? []).filter((name) => !formerlyRequired.has(name)), ...required],
          remove: (state.extensions?.remove ?? []).filter((name) => !required.includes(name)),
        };
        previous.policy = spec.policy;
        await reconcileAgentTools(tx, previous.agentId as ConversationId, this.writerNames(opened.packs));
        return previous.agentId as ConversationId;
      }
      if (this.packs.list().find((pack) => pack.id === packId)?.lifecycle === "draining")
        throw invalid(`Pack ${packId} is not accepting new managed agents`);
      const conversation = await tx.createConversation({ ownership: { kind: "ownerless" } });
      await configureAgent(tx, conversation.id, {
        model: this.routedModel({ provider: row.provider, modelId: row.model }), cwd: row.cwd,
        ...spec.agent,
      });
      await ensureCoreAgent(tx, conversation.id);
      const state = await tx.doc(AgentDoc, conversation.id);
      const selected = Array.isArray(state.extensions) ? state.extensions : [CodingTools.name, ...(state.extensions?.add ?? [])];
      state.extensions = [...new Set([...selected, ...required])];
      await reconcileAgentTools(tx, conversation.id, this.writerNames(opened.packs));
      doc.items[key] = { packId, key: spec.key, agentId: conversation.id as number, policy: spec.policy };
      return conversation.id;
    }, context);
    const conversation = await opened.harness.conversation(id, context);
    if (!conversation) throw new ApiFault("unavailable", `Managed agent ${spec.key} is missing; preserving its identity`);
    this.conversationHomes.set(conversation, opened.harness);
    if (!this.names(row.id).has(id as number)) this.setAgentName(row, id as number, spec.name);
    this.notify();
    return { conversation, summary: await this.agentSummary(row, conversation) };
  }

  private async managedPolicy(harness: Harness, id: ConversationId) {
    return Object.values((await harness.snapshot(ManagedAgents, ctx))?.items ?? {}).find((item) => item.agentId === (id as number));
  }

  private serializeSessions<T>(work: () => Promise<T>): Promise<T> {
    const result = this.sessionOperation.then(work, work);
    this.sessionOperation = result.then(() => undefined, () => undefined);
    return result;
  }

  installPackRuntime(id: string, runtime: PackRuntime) {
    return this.serializeSessions(() => this.installPackRuntimeNow(id, runtime));
  }

  /** The live runtime module instance for a pack, when one is loaded in this process (#191). */
  packRuntime(id: string): PackRuntime | undefined { return this.runtimes.get(id); }

  private async installPackRuntimeNow(id: string, runtime: PackRuntime) {
    if (this.runtimes.has(id)) throw invalid(`Pack ${id} is already loaded`);
    const prepared: { opened: Opened; row: SessionRow; bundle: ContributionBundle }[] = [];
    const failedSessions = new Set<string>();
    for (const opened of this.opened.values()) {
      const row = opened.row;
      try {
        prepared.push({ opened, row, bundle: opened.packs.prepare(id, await this.packInitialization(id, () => runtime.session(this.packSession(id, row), ctx))) });
      } catch (error) {
        // One session's failed contribution preparation degrades only that session; the runtime still
        // installs for every other open session (#191).
        this.noteSessionPackError(row.id, id);
        this.packs.noteFailure(id, `Session ${row.name}: ${error instanceof Error ? error.message : String(error)}`);
        failedSessions.add(row.id);
      }
    }
    await this.validatePackOwners([...this.opened.values()].flatMap((opened) => [...opened.packs.bundles.values()]).concat(prepared.map(({ bundle }) => bundle)));
    for (const { opened, bundle } of prepared) {
      const writers = this.writerNames(opened.packs, bundle);
      for (const record of await this.scanAll(opened.harness))
        await opened.harness.commit((tx) => reconcileAgentTools(tx, record.id, writers), ctx);
      await this.rememberPackMembers(opened.harness, bundle);
    }
    for (const { opened, bundle } of prepared) {
      opened.packs.publish(bundle);
      for (const { extension } of bundle.extensions) opened.extensions[extension.name] = extension;
    }
    this.runtimes.set(id, runtime);
    if (!this.packs.isActive(id)) await this.capturePackDrain(id);
    else for (const { opened } of prepared) await this.clearPackDrain(id, opened.harness);
    if (!this.recoveryHeld) for (const { row } of prepared)
      await this.packInitialization(id, async () => {
        try { await runtime.ready?.(this.packSession(id, row), ctx); }
        catch (error) {
          this.noteSessionPackError(row.id, id);
          this.packs.noteFailure(id, `Session ${row.name}: ${error instanceof Error ? error.message : String(error)}`);
        }
      });
    if (failedSessions.size) this.notify();
  }

  /**
   * Hot refresh: replace an already-loaded pack runtime module instance in every open session that
   * contributes it, without closing or reopening any session harness (#191). Sessions with in-flight
   * pack work are never swapped mid-task: the whole refresh defers and each affected session gets a
   * persisted notice instead. A per-session refresh failure is isolated: that session keeps (or is
   * restored to) the previous contribution while the rest of the upgrade proceeds.
   */
  refreshPackRuntime(id: string, runtime: PackRuntime): Promise<{ refreshed: string[]; deferred: string[]; failed: { sessionId: string; message: string }[] }> {
    return this.serializeSessions(() => this.refreshPackRuntimeNow(id, runtime));
  }

  /** Session ids whose in-flight pack work blocks a hot runtime refresh (#191). */
  async packBusySessions(id: string): Promise<string[]> {
    const busy: string[] = [];
    for (const [sessionId, opened] of this.opened) {
      if (!opened.packs.bundles.has(id)) continue;
      if (await this.sessionHasPackLiveWork(id, sessionId, opened)) busy.push(sessionId);
    }
    return busy;
  }

  private async refreshPackRuntimeNow(id: string, runtime: PackRuntime) {
    const prior = this.runtimes.get(id);
    if (!prior) throw invalid(`Pack ${id} is not loaded`);
    const contributing = [...this.opened.entries()].filter(([, opened]) => opened.packs.bundles.has(id));
    const deferred = await this.packBusySessions(id);
    if (deferred.length) {
      this.notePackUpgradeDeferral(id, deferred.length,
        `Pack ${id} was upgraded, but this session has in-flight pack work; the session keeps running the previous version until the work settles and the runtime is reloaded, or the session is restarted`);
      return { refreshed: [], deferred, failed: [] as { sessionId: string; message: string }[] };
    }
    // A completed refresh clears any stale deferral notices before the new per-session notices land.
    this.clearPackUpgradeDeferral(id);
    await prior.quiesce(ctx);
    const prepared: { opened: Opened; row: SessionRow; bundle: ContributionBundle }[] = [];
    const failed: { sessionId: string; message: string }[] = [];
    for (const [sessionId, opened] of contributing) {
      try {
        opened.packs.remove(id);
        const bundle = opened.packs.prepare(id, await this.packInitialization(id, () => runtime.session(this.packSession(id, opened.row), ctx)));
        prepared.push({ opened, row: opened.row, bundle });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        failed.push({ sessionId, message });
        this.noteSessionPackError(sessionId, id);
        // Isolation: restore the previous contribution so the session keeps working on the old version.
        try {
          opened.packs.publish(opened.packs.prepare(id, await this.packInitialization(id, () => prior.session(this.packSession(id, opened.row), ctx))));
          this.notePackSessionNotice(sessionId, id, `Pack ${id} could not be refreshed in this session (${message}); the session keeps running the previous version`);
        } catch (restoreError) {
          // Nothing salvageable: the session degrades without the pack until it is reopened.
          this.notePackSessionNotice(sessionId, id, `Pack ${id} could not be refreshed in this session (${message}) and the previous contribution could not be restored (${restoreError instanceof Error ? restoreError.message : String(restoreError)}); restart the session`);
        }
      }
    }
    try {
      if (prepared.length) {
        await this.validatePackOwners(
          [...this.opened.values()].flatMap((opened) => [...opened.packs.bundles.values()])
            .concat(prepared.map(({ bundle }) => bundle)));
      }
    } catch (error) {
      // A global ownership conflict rolls every session back to the previous version; nothing swapped.
      for (const { opened } of prepared) {
        opened.packs.remove(id);
        try {
          const restored = opened.packs.prepare(id, await this.packInitialization(id, () => prior.session(this.packSession(id, opened.row), ctx)));
          opened.packs.publish(restored);
        } catch { /* leave the degraded session; the upgrade is already failing */ }
      }
      throw error;
    }
    for (const { opened, bundle } of prepared) {
      const writers = this.writerNames(opened.packs, bundle);
      for (const record of await this.scanAll(opened.harness))
        await opened.harness.commit((tx) => reconcileAgentTools(tx, record.id, writers), ctx);
      await this.rememberPackMembers(opened.harness, bundle);
    }
    for (const { opened, bundle } of prepared) {
      opened.packs.publish(bundle);
      for (const { extension } of bundle.extensions) opened.extensions[extension.name] = extension;
    }
    this.runtimes.set(id, runtime);
    if (!this.packs.isActive(id)) await this.capturePackDrain(id);
    else for (const { opened } of prepared) await this.clearPackDrain(id, opened.harness);
    if (!this.recoveryHeld) for (const { row } of prepared)
      await this.packInitialization(id, async () => {
        try { await runtime.ready?.(this.packSession(id, row), ctx); }
        catch (error) {
          this.noteSessionPackError(row.id, id);
          this.packs.noteFailure(id, `Session ${row.name}: ${error instanceof Error ? error.message : String(error)}`);
        }
      });
    this.notify();
    return { refreshed: prepared.map(({ row }) => row.id), deferred, failed };
  }

  /** Per-session live work for one pack: the granular swap-safety gate for hot refreshes (#191).
   *  Unlike packHasLiveWork, this excludes caution-scoped session errors so unrelated failures never
   *  block a refresh of a session that demonstrably has no in-flight pack work. */
  private async sessionHasPackLiveWork(id: string, sessionId: string, opened: Opened): Promise<boolean> {
    const bundle = opened.packs.bundles.get(id);
    if (!bundle) return false;
    const ownedTools = new Set(bundle.extensions.flatMap(({ extension }) => (extension.tools ?? []).map((tool) => tool.name)));
    const managed = new Set(Object.values((await opened.harness.snapshot(ManagedAgents, ctx))?.items ?? {}).filter((item) => item.packId === id).map((item) => item.agentId));
    const inspection = await opened.harness.inspect(ctx);
    const boundary = this.drainingWork.get(id)?.get(opened.harness);
    if (inspection.submissions.some((submission) => boundary?.submissions.has(submission.id))) return true;
    if (inspection.submissions.some((item) => managed.has(item.conversationId as number))) return true;
    for (const { record } of inspection.tasks) {
      if (boundary && await this.admitPackTask(id, opened.harness, record.id)) return true;
      if (bundle.taskNames.has(record.kind) || managed.has(record.conversationId as number)) return true;
      if (record.kind === "pi.tool") {
        const label = await this.taskLabel(opened.harness, this.taskNode(record));
        if (label?.label && ownedTools.has(label.label)) return true;
      }
    }
    return false;
  }

  /** Persisted per-session notice that a hot upgrade could not be applied to the live runtime yet (#191). */
  private packNotices = new Map<string, Map<string, string>>();
  notePackUpgradeDeferral(id: string, sessionCount: number, message: string) {
    for (const [sessionId, opened] of this.opened) {
      if (!opened.packs.bundles.has(id) && !(this.sessionPackRefs.get(sessionId)?.has(id))) continue;
      const notices = this.packNotices.get(sessionId) ?? new Map<string, string>();
      notices.set(id, sessionCount > 0 ? message : `Pack ${id} was upgraded; restart the session to pick up the new version`);
      this.packNotices.set(sessionId, notices);
    }
    this.notify();
  }
  /** Per-session notice for an isolated hot-refresh failure on that session (#191). */
  private notePackSessionNotice(sessionId: string, id: string, message: string) {
    const notices = this.packNotices.get(sessionId) ?? new Map<string, string>();
    notices.set(id, message);
    this.packNotices.set(sessionId, notices);
    this.notify();
  }
  clearPackUpgradeDeferral(id: string) {
    let changed = false;
    for (const notices of this.packNotices.values()) { if (notices.delete(id)) changed = true; }
    if (changed) this.notify();
  }
  packNoticesFor(sessionId: string): string[] { return [...(this.packNotices.get(sessionId)?.values() ?? [])]; }

  removePackRuntime(id: string) {
    return this.serializeSessions(async () => {
      for (const opened of this.opened.values()) {
        const bundle = opened.packs.bundles.get(id);
        if (!bundle) continue;
        for (const { extension } of bundle.extensions) delete opened.extensions[extension.name];
        opened.packs.remove(id);
      }
      this.runtimes.delete(id);
      this.drainingWork.delete(id);
    });
  }

  private openPackService(id: string, key: string, dataDir: string, options: Parameters<PackHost["durable"]["open"]>[1], context: Context): Promise<Harness> {
    if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,95}$/.test(key)) throw invalid("Invalid durable service key");
    const existing = this.services.get(id)?.get(key);
    if (existing) return Promise.resolve(existing.harness);
    if (this.closing) throw new ApiFault("unavailable", "Fleet is shutting down");
    const loadKey = JSON.stringify([id, key]);
    const pending = this.serviceLoads.get(loadKey);
    if (pending) return pending;
    const load = (async () => {
      context.abortSignal?.throwIfAborted();
      const path = options.legacyPath ? resolve(options.legacyPath) : join(dataDir, "durable", `${key}.sqlite`);
      if (options.legacyPath && !path.startsWith(`${resolve(this.options.dataDir)}/`)) throw invalid("Legacy service path is outside Fleet data");
      await mkdir(dirname(path), { recursive: true, mode: 0o700 });
      const unlock = lockFile(`${path}.lock`);
      let harness: Harness | undefined;
      try {
        const registry = createRegistry();
        const catalog = new SessionPacks(registry, { tasks: [], defs: [], start: async () => { throw invalid("No core jobs in a private service"); } }, () => true, () => true);
        catalog.publish(catalog.prepare(id, { extensions: options.extensions.map((extension) => ({ extension, selection: "managed", title: extension.name, description: "" })), tasks: options.tasks }));
        harness = await Harness.open(await openNodeSqliteStorage(path), {
          models: this.models, registry,
          env: ({ cwd }) => new NodeExecutionEnv({ cwd: cwd ?? options.cwd, shellEnv: this.shellEnv() }),
          conversationCreated: async (tx, conversation) => {
            if (!conversation.parent && !conversation.owner) await configureAgent(tx, conversation.id, { cwd: options.cwd, model: this.routedModel(options.model) });
          },
          settings: { extensions: options.extensions },
          onReport: (report) => console.error(`[pack ${id}]`, report),
        }, context);
        for (const record of await this.scanAll(harness)) {
          const conversation = (await harness.conversation(record.id, context))!;
          const previous = (await conversation.agent(context)).model;
          const model = this.routedModel(previous);
          if (previous?.provider !== model.provider || previous.modelId !== model.modelId) await conversation.configure({ model }, context);
        }
        const observation = harness.observeCommits({ advance: () => this.notify(), end() {} });
        const unsubscribe = () => observation.detach();
        let services = this.services.get(id);
        if (!services) this.services.set(id, services = new Map());
        services.set(key, { harness, unlock, unsubscribe });
        if (this.running && !this.recoveryHeld && this.runtimes.has(id)) harness.resume();
        return harness;
      } catch (error) {
        try { await harness?.close(ctx); } finally { unlock(); }
        throw error;
      }
    })().finally(() => this.serviceLoads.delete(loadKey));
    this.serviceLoads.set(loadKey, load);
    return load;
  }

  resumePackServices(id: string) {
    if (this.running && !this.recoveryHeld) for (const { harness } of this.services.get(id)?.values() ?? []) harness.resume();
  }

  async closePackServices(id: string) {
    const services = this.services.get(id);
    if (!services) return;
    const errors: unknown[] = [];
    for (const { harness, unlock, unsubscribe } of services.values()) {
      unsubscribe();
      try { await harness.close(ctx); } catch (error) { errors.push(error); } finally { unlock(); }
    }
    this.services.delete(id);
    if (errors.length) throw new AggregateError(errors, `Could not close pack ${id} services`);
  }

  private shellEnv() {
    return Object.fromEntries(["PATH", "HOME", "USER", "SHELL", "TMPDIR", "LANG", "TERM"].flatMap((key) => process.env[key] ? [[key, process.env[key]!]] : []));
  }

  private async validatePackOwners(bundles: Iterable<ContributionBundle>, extraHarness?: Harness) {
    const installed = new Set(this.packs.list().map((pack) => pack.id));
    const retained: { id: string; members: PackOwnership }[] = [];
    const harnesses = new Set([...this.opened.values()].map(({ harness }) => harness));
    if (extraHarness) harnesses.add(extraHarness);
    for (const harness of harnesses)
      for (const [id, members] of Object.entries((await harness.snapshot(PackMembers, ctx))?.items ?? {}))
        if (installed.has(id)) retained.push({ id, members });
    validateContributionOwnership(bundles, retained);
  }

  async forgetPackMembers(id: string) {
    for (const { harness } of this.opened.values()) await harness.commit(async (tx) => {
      delete (await tx.doc(PackMembers)).items[id];
      delete (await tx.doc(PackDrain)).items[id];
    }, ctx);
    this.drainingWork.delete(id);
  }

  private async rememberPackMembers(harness: Harness, bundle: ContributionBundle) {
    const members: PackOwnership = {
      extensions: bundle.extensions.map(({ extension }) => extension.name),
      optional: bundle.extensions.filter((member) => member.selection === "optional").map(({ extension }) => extension.name),
      tools: bundle.extensions.flatMap(({ extension }) => (extension.tools ?? []).map((tool) => tool.name)),
      tasks: [...bundle.taskNames], documents: bundle.documents.map(({ token }) => token.definition.kind), jobs: bundle.jobs.map((job) => job.definition.id),
    };
    await harness.commit(async (tx) => {
      const doc = await tx.doc(PackMembers), previous = doc.items[bundle.id];
      for (const kind of Object.keys(members) as (keyof PackOwnership)[]) members[kind] = [...new Set([...(previous?.[kind] ?? []), ...members[kind]])];
      doc.items[bundle.id] = members;
    }, ctx);
  }

  /** Live harnesses of opened sessions, for registry-side drain bookkeeping. */
  openedHarnesses(): Harness[] { return [...this.opened.values()].map(({ harness }) => harness); }

  /** Drop a captured drain boundary so the pack admits sessions again after a refused upgrade. */
  async clearPackDrainBoundary(id: string, harness: Harness) { await this.clearPackDrain(id, harness); }

  private async clearPackDrain(id: string, harness: Harness) {
    const boundaries = this.drainingWork.get(id);
    boundaries?.delete(harness);
    if (boundaries && ![...this.opened.values()].some(({ harness: opened }) => boundaries.has(opened)))
      this.drainingWork.delete(id);
    if ((await harness.snapshot(PackDrain, ctx))?.items[id]) await harness.commit(async (tx) => {
      delete (await tx.doc(PackDrain)).items[id];
    }, ctx);
  }

  async capturePackDrain(id: string) {
    let harnesses = this.drainingWork.get(id);
    if (!harnesses) this.drainingWork.set(id, harnesses = new WeakMap());
    for (const opened of this.opened.values()) {
      if (harnesses.has(opened.harness)) continue;
      let saved = (await opened.harness.snapshot(PackDrain, ctx))?.items[id];
      if (!saved) {
        const bundle = opened.packs.bundles.get(id);
        if (!bundle) continue;
        const names = new Set(bundle.extensions.map(({ extension }) => extension.name));
        const managed = new Set(Object.values((await opened.harness.snapshot(ManagedAgents, ctx))?.items ?? {}).filter((item) => item.packId === id).map((item) => item.agentId));
        const inspection = await opened.harness.inspect(ctx);
        const conversations = new Set([...inspection.tasks.map(({ record }) => record.conversationId), ...inspection.submissions.map((submission) => submission.conversationId)]);
        const selected = new Set<number>(managed);
        for (const conversationId of conversations) {
          const conversation = await opened.harness.conversation(conversationId, ctx);
          if (conversation && (await conversation.agent(ctx)).extensions.some((extension) => names.has(extension.name))) selected.add(conversationId as number);
        }
        saved = {
          tasks: inspection.tasks.filter(({ record }) => bundle.taskNames.has(record.kind) || selected.has(record.conversationId as number)).map(({ record }) => record.id as number),
          submissions: inspection.submissions.filter((submission) => selected.has(submission.conversationId as number)).map((submission) => submission.id as number),
        };
        const boundary = { tasks: new Set(saved.tasks.map((task) => task as TaskId)), submissions: new Set(saved.submissions.map((submission) => submission as SubmissionId)) };
        // The in-memory gate closes before the durable boundary write; no new call can pass while it is published.
        harnesses.set(opened.harness, boundary);
        await opened.harness.commit(async (tx) => { (await tx.doc(PackDrain)).items[id] = saved!; }, ctx);
      } else harnesses.set(opened.harness, { tasks: new Set(saved.tasks.map((task) => task as TaskId)), submissions: new Set(saved.submissions.map((submission) => submission as SubmissionId)) });
    }
  }

  private async admitPackTask(id: string, harness: Harness, taskId: TaskId): Promise<boolean> {
    const boundary = this.drainingWork.get(id)?.get(harness);
    if (!boundary) return this.packs.isActive(id);
    const first = await harness.getTask(taskId, ctx);
    let task = first;
    while (task) {
      if (boundary.tasks.has(task.id)) return true;
      task = task.owner === undefined ? undefined : await harness.getTask(task.owner, ctx);
    }
    const run = first ? (await harness.snapshot(LiveDoc, first.conversationId, ctx))?.run : undefined;
    return run?.inputs.some((submission) => boundary.submissions.has(submission)) ?? false;
  }

  async packHasLiveWork(id: string) {
    if ((this.packStarts.get(id) ?? 0) > 0) return true;
    for (const [sessionId, opened] of this.opened) {
      if (await this.sessionHasPackLiveWork(id, sessionId, opened)) return true;
      if (opened.packs.bundles.has(id) && this.errors.has(sessionId)) return true;
    }
    for (const { harness } of this.services.get(id)?.values() ?? []) {
      const inspection = await harness.inspect(ctx);
      if (inspection.tasks.length || inspection.submissions.length) return true;
    }
    // Error caution is scoped to sessions that demonstrably reference the pack (#166): a bundle above,
    // a pack-attributed open failure, or the last recorded pack membership of a session that now fails
    // to open. Unrelated session errors no longer block every pack (previously `errors.size > 0`).
    for (const sessionId of this.errors.keys()) {
      if (this.sessionErrorPacks.get(sessionId)?.has(id)) return true;
      if (this.sessionPackRefs.get(sessionId)?.has(id)) return true;
    }
    for (const { harness } of this.services.get(id)?.values() ?? []) {
      const inspection = await harness.inspect(ctx);
      if (inspection.tasks.length || inspection.submissions.length) return true;
    }
    return false;
  }

  async packHasReferences(id: string) {
    if (await this.packHasLiveWork(id)) return true;
    for (const opened of this.opened.values()) {
      if (Object.values((await opened.harness.snapshot(ManagedAgents, ctx))?.items ?? {}).some((item) => item.packId === id)) return true;
      const names = new Set([...(opened.packs.bundles.get(id)?.extensions.map(({ extension }) => extension.name) ?? []),
        ...((await opened.harness.snapshot(PackMembers, ctx))?.items[id]?.extensions ?? []),
        ...(this.packs.list().find((pack) => pack.id === id)?.components.extensions.map((member) => member.id) ?? []), `${id}.tools`]);
      // Live conversations only: a task-owned conversation whose owner task has
      // settled can never execute again, so its inherited extension config must
      // not block uninstall. Root conversations always count: they can receive
      // new work even when idle.
      const inspection = await opened.harness.inspect(ctx);
      const liveTasks = new Set(inspection.tasks.map(({ record }) => String(record.id)));
      const live = new Set([...inspection.tasks.map(({ record }) => record.conversationId as number),
        ...inspection.submissions.map((submission) => submission.conversationId as number)]);
      for (const record of await this.scanAll(opened.harness)) {
        // Roots always count (they can receive new work). A task-owned
        // conversation whose owner task has settled can never execute again, so
        // its inherited extension config must not block uninstall forever.
        if (record.owner?.taskId !== undefined && !liveTasks.has(String(record.owner.taskId as unknown as string))) continue;
        // Effective config, not the stored delta: derived workers inherit the
        // parent's extension delta in their AgentDoc, and a selection the agent
        // does not actually run (inherited but disabled, or removed) must not
        // block uninstall forever.
        if (await this.agentSelectsExtension(opened.harness, record.id, names)) return true;
      }
    }
    return false;
  }

  /** Operator-facing detail of what currently references a pack. */
  async uninstallBlockers(id: string): Promise<string> {
    const details: string[] = [];
    if ((this.packStarts.get(id) ?? 0) > 0) details.push("admitted tasks this boot");
    for (const [sessionId, opened] of this.opened) {
      if (!opened.packs.bundles.has(id)) continue;
      const inspection = await opened.harness.inspect(ctx);
      for (const { record } of inspection.tasks) {
        if (record.kind !== "pi.tool" && !String(record.kind).includes(id)) continue;
        details.push(`live task ${String(record.id)} (${String(record.kind)}) in session ${sessionId}`);
      }
      for (const managed of Object.values((await opened.harness.snapshot(ManagedAgents, ctx))?.items ?? {}) as Array<{ packId: string; agentId: number | string }>) {
        if (managed.packId === id) details.push(`managed agent ${managed.agentId} in session ${sessionId}`);
      }
      const names = new Set([...(opened.packs.bundles.get(id)?.extensions.map(({ extension }: { extension: { name: string } }) => extension.name) ?? []),
        ...((await opened.harness.snapshot(PackMembers, ctx))?.items[id]?.extensions ?? []), `${id}.tools`]);
      const liveTasks = new Set(inspection.tasks.map(({ record }) => String(record.id)));
      const live = new Set([...inspection.tasks.map(({ record }) => record.conversationId as number),
        ...inspection.submissions.map((submission) => submission.conversationId as number)]);
      for (const record of await this.scanAll(opened.harness)) {
        if (record.owner?.taskId !== undefined && !liveTasks.has(String(record.owner.taskId as unknown as string))) continue;
        if (await this.agentSelectsExtension(opened.harness, record.id, names)) details.push(`agent ${record.id} in session ${sessionId} selects its extensions`);
      }
    }
    return details.length ? ` (${details.slice(0, 8).join("; ")})` : "";
  }

  /** True when the agent's effective extension config selects any of `names`. */
  async agentSelectsExtension(harness: Harness, conversationId: number, names: Set<string>): Promise<boolean> {
    const conversation = await harness.conversation(conversationId as ConversationId, ctx);
    if (!conversation) return false;
    const agent = await conversation.agent(ctx);
    return (agent?.extensions ?? []).some((extension) => names.has(extension.name));
  }



  /** Commit a namespaced spawn identity atomically with the session row. */
  async create(body: CreateSessionBody, spawnKey?: string, spawnNamespace = "core"): Promise<SessionSummary> {
    if (this.recoveryHeld) throw new ApiFault("unavailable", `Session recovery is paused: ${this.packs.recoveryProblems().join("; ")}`);
    return this.createPreparedSession(await this.prepareSessionCreate(body), spawnKey, spawnNamespace);
  }

  private async createPreparedSession(prepared: PreparedSessionCreate, spawnKey: string | undefined, spawnNamespace: string): Promise<SessionSummary> {
    if (this.closing) throw new ApiFault("unavailable", "Fleet is shutting down");
    if (this.recoveryHeld) throw new ApiFault("unavailable", "Session recovery is paused pending explicit pack activation");
    const id = randomUUID();
    const row: SessionRow = {
      id,
      name: prepared.name,
      cwd: prepared.cwd,
      dbPath: join(this.sessionsDir, id, "agent.sqlite"),
      createdAt: Date.now(),
      model: prepared.model.modelId,
      provider: prepared.model.provider,
    };
    await this.openAgent(row, true, prepared.thinkingLevel);
    this.catalog.exec("BEGIN");
    try {
      this.catalog
        .prepare("INSERT INTO sessions VALUES(?,?,?,?,?,?,?)")
        .run(id, row.name, prepared.cwd, row.dbPath, row.createdAt, row.model, row.provider);
      if (spawnKey) this.catalog.prepare("INSERT OR REPLACE INTO session_spawns(namespace,key,sessionId) VALUES(?,?,?)").run(spawnNamespace, spawnKey, id);
      this.catalog.exec("COMMIT");
    } catch (e) {
      this.catalog.exec("ROLLBACK");
      throw e;
    }
    this.notify();
    return this.sessionSummary(row);
  }

  /**
   * The start_session tool. A replay of the same tool call (same `key`) finds the session it created, and the first
   * prompt reuses its requestId, so a crash never starts a second session or sends the prompt twice.
   */
  spawnSession: SpawnSession = (input) => this.spawnSessionInNamespace(input, "core");

  private async spawnSessionInNamespace(input: Parameters<SpawnSession>[0], namespace: string, prepared?: PreparedSessionCreate): Promise<PackSessionStartResult> {
    const found = this.catalog.prepare("SELECT sessionId FROM session_spawns WHERE namespace=? AND key=?").get(namespace, input.key) as
      | { sessionId: string }
      | undefined;
    const existing = found && this.list().find((r) => r.id === found.sessionId);
    if (found && !existing && namespace.startsWith("pack:"))
      throw new ApiFault("unavailable", `Pack session ${input.key} was archived; refusing to recreate it`);
    const session = existing
      ? await this.sessionSummary(existing)
      : await this.createPreparedSession(
          prepared ?? await this.prepareSessionCreate({ name: input.name, cwd: input.cwd, model: input.model, thinkingLevel: input.thinkingLevel }),
          input.key,
          namespace,
        );
    if (!input.prompt) return { session };
    const { c } = await this.resolveAgent(session.id, "main");
    const submission = await this.send(c, { content: input.prompt, requestId: `${input.key}:prompt` });
    return { session, submissionId: submission.id as number };
  }

  rename(row: SessionRow, name: unknown) {
    if (typeof name !== "string" || !name.trim()) throw invalid("A name is required");
    this.catalog.prepare("UPDATE sessions SET name=? WHERE id=?").run(name.trim().slice(0, 100), row.id);
    this.notify();
    return this.sessionSummary(this.row(row.id));
  }

  /** Stop all work, close the harness and move its files to archive/. Nothing is deleted.
   * Archiving a session implies every agent in it is gone with it; per-agent archive rows do not survive. */
  async archive(row: SessionRow) {
    const opened = this.opened.get(row.id);
    if (opened) {
      for (const record of await this.scanAll(opened.harness)) {
        const c = await opened.harness.conversation(record.id, ctx);
        if (c) await c.abort(ctx, { background: true }).catch(() => {});
      }
      opened.unsubscribe();
      try {
        await opened.harness.close(ctx);
      } finally {
        opened.unlock();
      }
      this.opened.delete(row.id);
    }
    this.artifactStores.delete(row.id);
    await mkdir(this.archiveDir, { recursive: true });
    const target = join(this.archiveDir, `${row.id}-${Date.now()}`);
    try {
      await renamePath(dirname(row.dbPath), target);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
    }
    this.catalog.prepare("DELETE FROM conversation_names WHERE sessionId=?").run(row.id);
    this.catalog.prepare("DELETE FROM agent_archive WHERE sessionId=?").run(row.id);
    this.catalog.prepare("DELETE FROM sessions WHERE id=?").run(row.id);
    this.errors.delete(row.id);
    this.notify();
    return { archived: target };
  }

  /**
   * Archive one agent: stop its work and the work of every subagent it owns, then hide it from
   * the default lists. Nothing is deleted; the agent stays resolvable read-only until unarchived.
   */
  async archiveAgent(row: SessionRow, c: Conversation) {
    const h = this.harness(row);
    const records = await this.scanAll(h);
    const owned = new Set<number>([c.id as number]);
    let grew = true;
    while (grew) {
      grew = false;
      for (const record of records) {
        const id = record.id as number;
        const owner = record.owner?.conversationId as number | undefined;
        if (owner !== undefined && owned.has(owner) && !owned.has(id)) {
          owned.add(id);
          grew = true;
        }
      }
    }
    for (const id of owned) {
      const conversation = await h.conversation(id as ConversationId, ctx);
      if (conversation) await conversation.abort(ctx, { background: true }).catch(() => {});
    }
    this.catalog
      .prepare("INSERT INTO agent_archive(sessionId,agentId,archivedAt) VALUES(?,?,?) ON CONFLICT(sessionId,agentId) DO NOTHING")
      .run(row.id, c.id as number, Date.now());
    this.notify();
    return { archived: c.id as number };
  }

  async unarchiveAgent(row: SessionRow, c: Conversation) {
    this.catalog.prepare("DELETE FROM agent_archive WHERE sessionId=? AND agentId=?").run(row.id, c.id as number);
    this.notify();
    return { unarchived: c.id as number };
  }

  // ------------------------------------------------------- durable run archive

  /** Explicitly archived durable runs of one owner conversation. */
  private archivedRunIds(sessionId: string, conversationId: number) {
    return new Set(
      (
        this.catalog
          .prepare("SELECT runId FROM run_archive WHERE sessionId=? AND conversationId=?")
          .all(sessionId, conversationId) as { runId: number }[]
      ).map((r) => r.runId),
    );
  }

  private runDoc(row: SessionRow, c: Conversation) {
    return this.harness(row).snapshot(JobRuns, c.id as ConversationId, ctx);
  }

  /**
   * Durable run list for one owner. `active` (the default) hides archived runs and runs whose
   * worker is archived (transitively); `archived` returns only those; `all` returns everything.
   * Nothing is deleted: history, receipts and results stay readable in `all` and archive views.
   */
  async runs(row: SessionRow, c: Conversation, filter: "active" | "archived" | "all" = "active") {
    const doc = await this.runDoc(row, c);
    const items = Object.values(doc?.items ?? {});
    if (filter === "all") return items.sort((a, b) => b.id - a.id);
    const archived = this.archivedRunIds(row.id, c.id as number);
    const records = await this.scanAll(this.harness(row));
    const archive = this.archiveState(records, row.id);
    // A run is hidden when it is archived, or when every conversation owning its work is
    // hidden: the recorded child plus all task-owned workers of the run, even when
    // `childConversationId` was never set.
    const hidden = items
      .filter((run) => {
        if (archived.has(run.id)) return true;
        const workers = this.runWorkerIds(records, run);
        return workers.length > 0 && workers.every((id) => archive.hidden.has(id));
      })
      .map((run) => run.id);
    return items.filter((run) => hidden.includes(run.id) === (filter === "archived")).sort((a, b) => b.id - a.id);
  }

  /** Archived runs (and archived-worker runs) cannot be approved, aborted or restored through mutation APIs. */
  async assertRunActive(row: SessionRow, c: Conversation, runId: number) {
    if (this.archivedRunIds(row.id, c.id as number).has(runId))
      throw new ApiFault("archived", `Run ${runId} is archived; unarchive it first`);
  }

  /** Conversations owning one run's work: every task-owned worker of the run plus its recorded child. */
  private runWorkerIds(records: ConversationRecord[], run: JobRun) {
    const ids = new Set<number>();
    if (run.childConversationId !== undefined) ids.add(run.childConversationId as number);
    for (const record of records) {
      const owner = record.owner;
      if (owner?.taskId === run.id) ids.add(record.id as number);
    }
    return [...ids];
  }

  /**
   * Archive one durable run: stop its workers (each worker and everything it owns) and hide the
   * run from normal listings. Nothing is deleted; restore brings the run and its workers back
   * unless a descendant was archived independently. Idempotent: archiving twice keeps one archive row.
   */
  async archiveRun(row: SessionRow, c: Conversation, runId: number) {
    const run = (await this.runDoc(row, c))?.items[String(runId)];
    if (!run) throw notFound(`Run ${runId} was not found in this conversation`);
    if (this.archivedRunIds(row.id, c.id as number).has(runId))
      return { archived: runId, idempotent: true };
    const h = this.harness(row);
    // A run's workers are all task-owned conversations of the run, not only the recorded child:
    // sibling task-owned conversations (extra ensureAgent/peer workers) share the run id and the
    // frontend already groups them under the run. Archive each top-level worker with agent
    // archive semantics so it and everything it owns stop and become hidden; explicit
    // descendant archive rows survive a later restore.
    const records = await this.scanAll(h);
    const workers = this.runWorkerIds(records, run);
    for (const id of workers) {
      const worker = await h.conversation(id as ConversationId, ctx);
      if (worker) {
        await worker.abort(ctx, { background: true }).catch(() => {});
        await this.archiveAgent(row, worker);
      }
    }
    this.catalog
      .prepare("INSERT INTO run_archive(sessionId,conversationId,runId,archivedAt) VALUES(?,?,?,?) ON CONFLICT(sessionId,conversationId,runId) DO NOTHING")
      .run(row.id, c.id as number, runId, Date.now());
    this.notify();
    return { archived: runId };
  }

  /** Restore one durable run. Its worker returns too, unless it was archived independently. */
  async unarchiveRun(row: SessionRow, c: Conversation, runId: number) {
    const run = (await this.runDoc(row, c))?.items[String(runId)];
    const archived = this.archivedRunIds(row.id, c.id as number);
    if (!run || !archived.has(runId)) return { unarchived: runId, idempotent: true };
    this.catalog
      .prepare("DELETE FROM run_archive WHERE sessionId=? AND conversationId=? AND runId=?")
      .run(row.id, c.id as number, runId);
    // Restore the run's top-level workers, unless another archived run still claims one or a
    // descendant was archived independently (explicit agent_archive rows stay archived by
    // design, matching agent-archive restore semantics).
    const records = await this.scanAll(this.harness(row));
    const runs = (await this.runDoc(row, c))?.items ?? {};
    const archive = this.archiveState(records, row.id);
    for (const id of this.runWorkerIds(records, run)) {
      const otherRuns = Object.values(runs).some(
        (other) => other.id !== runId && other.childConversationId === id && archived.has(other.id),
      );
      if (otherRuns || !archive.archived.has(id)) continue;
      const conversation = await this.harness(row).conversation(id as ConversationId, ctx);
      if (conversation) await this.unarchiveAgent(row, conversation);
    }
    this.notify();
    return { unarchived: runId };
  }

  /** Agents archived explicitly or hidden by cascade cannot start new work until unarchived. */
  async assertAgentActive(row: SessionRow, agentId: number) {
    const h = this.harness(row);
    const records = await this.scanAll(h);
    const archive = this.archiveState(records, row.id);
    if (!archive.hidden.has(agentId)) return;
    if (archive.archived.has(agentId)) throw new ApiFault("archived", `Agent ${agentId} is archived; unarchive it first`);
    throw new ApiFault("archived", `Agent ${agentId} is hidden because its parent agent is archived; unarchive the parent first`);
  }

  openAgent(row: SessionRow, create = false, thinkingLevel: ThinkingLevel = "low") {
    return this.serializeSessions(() => this.openAgentNow(row, create, thinkingLevel));
  }

  private async openAgentNow(row: SessionRow, create: boolean, thinkingLevel: ThinkingLevel) {
    const current = this.opened.get(row.id);
    if (current) return current.harness;
    if (!create) await stat(row.dbPath);
    await mkdir(dirname(row.dbPath), { recursive: true });
    const unlock = lockFile(`${row.dbPath}.lock`);
    let harness: Harness | undefined;
    try {
      const shellEnv = this.shellEnv();
      const registry = createRegistry();
      const coreJobs = createJobs({ shared: this.shared, sessionId: row.id });
      const packs = new SessionPacks(registry, coreJobs, (id) => this.packs.isActive(id) && !(harness && this.drainingWork.get(id)?.has(harness)),
        (id, taskId) => harness ? this.admitPackTask(id, harness, taskId) : false);
      const jobs = packs.jobs();
      const compaction = () => this.compactionOf(row.id);
      const coreTools = createCoreTools(this.shared, row.id, this.spawnSession, jobs, [
        ...createArtifactTools(
          (input, context) => this.publishArtifact({ ...input, sessionId: row.id, agentId: String(input.agentId) }, context),
          async (input, context) => {
            const { h, c } = await this.resolveAgent(row.id, String(input.agentId));
            return this.artifactsFor(row).readText(h, row.id, c.id as number, input.uri.slice("fleet-artifact:".length), context, input.offset, input.maxBytes);
          },
        ),
        ...createPackAuthoringTools(this.packWorkflow, row.id),
      ], (input) => this.startPeer(row, input));
      registry.install(coreTools);
      // Pack extensions (installed packs, including agent-scope packs) are installed but not selected by default.
      const extensions: Record<string, Extension> = {};
      for (const [id, runtime] of this.runtimes) {
        try {
          const bundle = packs.prepare(id, await this.packInitialization(id, () => runtime.session(this.packSession(id, row), ctx)));
          await this.validatePackOwners([...this.opened.values()].flatMap((opened) => [...opened.packs.bundles.values()]).concat([...packs.bundles.values(), bundle]));
          packs.publish(bundle);
          for (const { extension } of bundle.extensions) extensions[extension.name] = extension;
        } catch (error) {
          // Attribute the open failure to the pack whose runtime produced it (#166).
          this.noteSessionPackError(row.id, id);
          throw error;
        }
      }
      harness = await Harness.open(
        await openNodeSqliteStorage(row.dbPath),
        {
          models: this.models,
          registry,
          env: ({ cwd }) => new NodeExecutionEnv({ cwd: cwd ?? row.cwd, shellEnv }),
          conversationCreated: async (tx, c) => {
            (await tx.doc(AgentCreation, c.id)).createdAt = Date.now();
            await tx.doc(Workspace, c.id);
            await tx.doc(JobRuns, c.id);
            await tx.doc(Artifacts, c.id);
            await tx.doc(PackReviewReceipts, c.id);
            await ensureCoreAgent(tx, c.id);
            await reconcileAgentTools(tx, c.id, this.writerNames(packs));
          },
          settings: {
            extensions: [coreTools],
            // Read at every use, so a PATCH .../compaction applies from the next request.
            get compaction() {
              return compaction();
            },
            progress: { partialIntervalMs: 100, outputIntervalMs: 100 },
          },
          onReport: (report) => console.error("[durable]", report),
        },
        ctx,
      );
      await harness.root(ctx, {
        agent: {
          cwd: row.cwd,
          model: { provider: row.provider, modelId: row.model },
          thinkingLevel,
          extensions: [coreTools],
        },
      });
      await this.validatePackOwners([...this.opened.values()].flatMap((opened) => [...opened.packs.bundles.values()]).concat([...packs.bundles.values()]), harness);
      for (const bundle of packs.bundles.values()) await this.rememberPackMembers(harness, bundle);
      // One-time migration: the session document becomes the sole managed identity authority.
      const legacy = this.catalog.prepare("SELECT role,agentId FROM proactive_agents WHERE sessionId=?").all(row.id) as { role: string; agentId: number }[];
      if (legacy.length) {
        await harness.commit(async (tx) => {
          const doc = await tx.doc(ManagedAgents);
          for (const { role, agentId } of legacy) {
            const key = JSON.stringify(["fleet-proactive-ops", role]);
            if (!doc.items[key]) doc.items[key] = {
              packId: "fleet-proactive-ops", key: role, agentId,
              policy: { derivedAgent: "detach", lockCwd: role.startsWith("incident:"), requiredExtensions: [role === "ops-desk" ? "proactive-ops-desk" : "proactive-incident-agent"] },
            };
          }
        }, ctx);
        this.catalog.prepare("DELETE FROM proactive_agents WHERE sessionId=?").run(row.id);
      }
      // Upgrade every saved selection and route models before recovery issues any request.
      for (const record of await this.scanAll(harness)) {
        const conversation = (await harness.conversation(record.id, ctx))!;
        await conversation.commit(async (tx) => {
          await ensureCoreAgent(tx, record.id);
          await reconcileAgentTools(tx, record.id, this.writerNames(packs));
        }, ctx);
        const previous = (await conversation.agent(ctx)).model;
        const routed = this.routedModel(previous);
        if (previous?.provider !== routed.provider || previous.modelId !== routed.modelId)
          await conversation.configure({ model: routed }, ctx);
      }
      const rootModel = (await (await harness.root(ctx)).agent(ctx)).model!;
      row.provider = rootModel.provider;
      row.model = rootModel.modelId;
      this.catalog.prepare("UPDATE sessions SET provider=?,model=? WHERE id=?").run(row.provider, row.model, row.id);
      const stopJobRuns = await observeJobRuns(harness, ctx);
      const notificationObservation = harness.observeCommits({ advance: () => this.notify(), end() {} });
      const stopNotifications = () => notificationObservation.detach();
      const unsubscribe = () => { stopJobRuns(); stopNotifications(); };
      this.opened.set(row.id, { row, harness, unlock, unsubscribe, jobs, extensions, registry, packs });
      this.errors.delete(row.id);
      this.sessionErrorPacks.delete(row.id);
      this.sessionPackRefs.set(row.id, new Set(packs.bundles.keys()));
      for (const id of packs.bundles.keys()) {
        if (!this.packs.isActive(id)) await this.capturePackDrain(id);
        else await this.clearPackDrain(id, harness);
      }
      if (this.running && !this.recoveryHeld) for (const [id, runtime] of this.runtimes)
        await this.packInitialization(id, async () => {
          try { await runtime.ready?.(this.packSession(id, row), ctx); }
          catch (error) { this.noteSessionPackError(row.id, id); throw error; }
        });
      if (create && this.running && !this.recoveryHeld) harness.resume();
      return harness;
    } catch (e) {
      this.opened.get(row.id)?.unsubscribe();
      this.opened.delete(row.id);
      await harness?.close(ctx).catch(() => {});
      unlock();
      throw e;
    }
  }

  async scanAll(h: Harness): Promise<ConversationRecord[]> {
    return h.commit(async (tx) => {
      let page = await tx.scanConversations({}, 1000);
      const records = [...page.items];
      while (page.next) {
        page = await tx.scanConversations({}, 1000, page.next);
        records.push(...page.items);
      }
      return records;
    }, ctx);
  }

  // ------------------------------------------------------------ agents

  /** Agent ids explicitly archived within a session. */
  private archivedIds(sessionId: string) {
    return new Set(
      (
        this.catalog.prepare("SELECT agentId FROM agent_archive WHERE sessionId=?").all(sessionId) as {
          agentId: number;
        }[]
      ).map((r) => r.agentId),
    );
  }

  /** Hidden = explicitly archived, or forked from / owned by a hidden agent, transitively. */
  private hiddenIds(records: ConversationRecord[], archived: Set<number>): Set<number> {
    const hidden = new Set(archived);
    let grew = true;
    while (grew) {
      grew = false;
      for (const record of records) {
        const id = record.id as number;
        if (hidden.has(id)) continue;
        const via = [record.parent?.conversationId as number | undefined, record.owner?.conversationId as number | undefined];
        if (via.some((p) => p !== undefined && hidden.has(p as number))) {
          hidden.add(id);
          grew = true;
        }
      }
    }
    return hidden;
  }

  private archiveState(records: ConversationRecord[], sessionId: string) {
    const archived = this.archivedIds(sessionId);
    return { archived, hidden: this.hiddenIds(records, archived) };
  }

  private names(sessionId: string) {
    return new Map(
      (
        this.catalog
          .prepare("SELECT conversationId,name FROM conversation_names WHERE sessionId=?")
          .all(sessionId) as { conversationId: number; name: string }[]
      ).map((r) => [r.conversationId, r.name]),
    );
  }

  private agentRef(record: ConversationRecord, names: Map<number, string>, archive: { archived: Set<number>; hidden: Set<number> }): AgentRef {
    const id = record.id as number;
    const kind = record.parent ? "fork" : record.owner ? "subagent" : "root";
    const custom = names.get(id);
    const derived =
      id === 1 ? "Main" : kind === "fork" ? `Fork #${id}` : kind === "subagent" ? `Subagent #${id}` : `Root #${id}`;
    return {
      id,
      name: custom ?? derived,
      named: custom !== undefined,
      kind,
      ...(record.parent ? { parentId: record.parent.conversationId as number, forkedAt: record.parent.at as number } : {}),
      ...(record.owner
        ? { ownerAgentId: record.owner.conversationId as number, ownerTaskId: record.owner.taskId as number }
        : {}),
      ...(archive.archived.has(id) ? { archived: true } : {}),
      ...(archive.hidden.has(id) && !archive.archived.has(id) ? { hiddenByCascade: true } : {}),
    };
  }

  /**
   * Agent list. `active` (the default) hides archived agents and everything forked from or owned
   * by them; `archived` returns only those; `all` returns everything. Nothing is deleted by
   * archiving: history, receipts and the session database stay untouched.
   */
  async agents(row: SessionRow, filter: "active" | "archived" | "all" = "active", tasks?: TaskNode[]): Promise<AgentSummary[]> {
    const h = this.opened.get(row.id)?.harness;
    if (!h) throw new ApiFault("unavailable", this.errors.get(row.id) ?? `Session ${row.name} is unavailable`);
    const names = this.names(row.id);
    const records = await this.scanAll(h);
    for (const record of records) {
      if (!names.has(record.id as number)) {
        const title = (await h.snapshot(SubagentTitle, record.id, ctx))?.title;
        if (title !== undefined) names.set(record.id as number, title);
      }
    }
    const archive = this.archiveState(records, row.id);
    const wanted =
      filter === "all" ? records : records.filter((record) => archive.hidden.has(record.id as number) === (filter === "archived"));
    const live = tasks ?? (await this.liveTasks(h));
    return Promise.all(wanted.map(async (record) => {
      const own = live.filter((t) => t.conversationId === (record.id as number));
      const conversation = await h.conversation(record.id, ctx);
      const entries = conversation ? (await conversation.context(ctx)).entries : [];
      return {
        completedReplyId: completedReplyId(entries, own.some(t => !t.background)),
        ...this.agentRef(record, names, archive),
        createdAt: (await h.snapshot(AgentCreation, record.id, ctx))?.createdAt || undefined,
        busy: own.some((t) => !t.background),
        background: own.filter((t) => t.background).length,
      };
    }));
  }

  async liveTasks(h: Harness): Promise<TaskNode[]> {
    const inspection = await h.inspect(ctx);
    const tasks = inspection.tasks.map(({ record }) => {
      const state = record.state as { status: string; checkpoint?: { phase?: string }; on?: readonly number[]; policy?: string };
      return this.taskNode({
        ...record,
        state: { status: state.status, phase: state.checkpoint?.phase, on: state.on, policy: state.policy },
      });
    });
    return this.labelTasks(h, tasks);
  }

  taskNode(t: unknown): TaskNode {
    const n = t as {
      id: number;
      kind: string;
      conversationId: number;
      owner?: number;
      background: boolean;
      abortRequested?: boolean;
      state: { status: string; phase?: string; on?: readonly number[]; policy?: string; outcome?: string };
      conversations?: readonly number[];
    };
    return {
      id: n.id,
      kind: n.kind,
      conversationId: n.conversationId,
      ...(n.owner !== undefined ? { owner: n.owner } : {}),
      background: !!n.background,
      ...(n.abortRequested ? { aborting: true } : {}),
      state: {
        status: n.state.status,
        ...(n.state.phase ? { phase: n.state.phase } : {}),
        ...(n.state.on ? { on: [...n.state.on] } : {}),
        ...(n.state.policy ? { policy: n.state.policy } : {}),
      },
      conversations: [...(n.conversations ?? [])],
    };
  }

  /** Agent by numeric id, `main`, or unique name (custom or derived, case-insensitive). */
  async resolveAgent(sessionRef: string, agentRef: string): Promise<Resolved> {
    const row = this.resolveSession(sessionRef);
    const h = this.harness(row);
    let id: number | undefined;
    if (/^\d+$/.test(agentRef)) id = Number(agentRef);
    else if (agentRef.toLowerCase() === "main") id = 1;
    else {
      const wanted = agentRef.toLowerCase();
      // Archived agents stay resolvable (read-only), so their names keep working.
      const matches = (await this.agents(row, "all"))
        .filter((a) => a.name.toLowerCase() === wanted);
      if (matches.length > 1) throw new ApiFault("ambiguous", `${matches.length} agents are named "${agentRef}"`);
      id = matches[0]?.id;
    }
    const c = id === undefined ? undefined : await h.conversation(id as ConversationId, ctx);
    if (!c) throw notFound(`No agent "${agentRef}" in session ${row.name}`);
    this.conversationHomes.set(c, h);
    return { row, h, c };
  }

  artifactsFor(row: SessionRow) {
    let artifacts = this.artifactStores.get(row.id);
    if (!artifacts) {
      artifacts = new ArtifactStore(dirname(row.dbPath), { deniedRoots: [this.options.dataDir] });
      this.artifactStores.set(row.id, artifacts);
    }
    return artifacts;
  }

  async publishArtifact(input: Parameters<PackHost["artifacts"]["publish"]>[0], context: Context) {
    const { row, h, c } = await this.resolveAgent(input.sessionId, input.agentId);
    return this.artifactsFor(row).publish(h, {
      ...input, sessionId: row.id, agentId: c.id as number,
      cwd: (await c.agent(context)).cwd ?? row.cwd,
    }, context);
  }

  async agentSummary(row: SessionRow, c: Conversation): Promise<AgentSummary> {
    const agents = await this.agents(row, "all");
    return agents.find((a) => a.id === (c.id as number))!;
  }

  /** Every tool of the agent's selected extensions, first definition per name, and the names it is offered. */
  private async toolsOf(c: Conversation) {
    const agent = await c.agent(ctx);
    const all = new Map<string, ToolRegistration>();
    for (const extension of agent.extensions)
      for (const tool of extension.tools ?? []) if (!all.has(tool.name)) all.set(tool.name, tool as ToolRegistration);
    return { agent, all: [...all.values()], offered: new Set(agent.tools.map((t) => t.name)) };
  }

  private writerNames(packs: SessionPacks, extra?: ContributionBundle) {
    const names = new Set(WRITE_TOOLS);
    for (const bundle of [...packs.bundles.values(), ...(extra ? [extra] : [])])
      for (const { extension } of bundle.extensions)
        for (const tool of extension.tools ?? []) if (!bundle.readOnlyTools.has(tool.name)) names.add(tool.name);
    return names;
  }

  async agentDetail(row: SessionRow, c: Conversation): Promise<AgentDetail> {
    const { agent, all, offered } = await this.toolsOf(c);
    const writers = this.writerNames(this.opened.get(row.id)!.packs);
    const readOnly = (await this.harness(row).snapshot(AgentPolicy, c.id, ctx))?.readOnly;
    return {
      ...(await this.agentSummary(row, c)),
      sessionId: row.id,
      config: {
        model: agent.model,
        thinkingLevel: agent.thinkingLevel as ThinkingLevel | undefined,
        instructions: agent.instructions,
        cwd: agent.cwd,
        maxTurns: agent.maxTurns,
        readOnly: readOnly ?? (all.some((tool) => writers.has(tool.name)) && all.filter((tool) => writers.has(tool.name)).every((tool) => !offered.has(tool.name))),
      },
      tools: all.map((t) => ({
        name: t.name,
        description: t.description,
        replay: (t.replay ?? "unsafe") as "safe" | "unsafe",
        parameters: JSON.parse(JSON.stringify(t.parameters ?? {})),
        writes: writers.has(t.name),
        offered: offered.has(t.name),
      })),
      extensions: agent.extensions.map((e) => e.name),
    };
  }

  setAgentName(row: SessionRow, agentId: number, name: unknown) {
    if (typeof name !== "string" || !name.trim()) throw invalid("A name is required");
    const clean = name.trim().slice(0, 100);
    if (/^\d+$/.test(clean) || clean.toLowerCase() === "main" && agentId !== 1)
      throw invalid("Agent names cannot be numbers or 'main'");
    this.catalog
      .prepare(
        "INSERT INTO conversation_names VALUES(?,?,?) ON CONFLICT(sessionId,conversationId) DO UPDATE SET name=excluded.name",
      )
      .run(row.id, agentId, clean);
    this.notify();
  }

  async startPeer(row: SessionRow, input: { key: string; from: number; name?: string; model?: string; cwd?: string; prompt?: string }) {
    const h = this.harness(row);
    const source = await this.resolveAgent(row.id, String(input.from));
    const parent = await source.c.agent(ctx);
    const managed = await this.managedPolicy(h, source.c.id);
    // Managed identities may contain restrictions beyond the general agent policy.
    if (managed) throw invalid("Managed agents cannot derive peers safely");
    const model = input.model === undefined ? parent.model : this.validateModel({ provider: parent.model?.provider ?? this.options.provider, modelId: input.model });
    const cwd = input.cwd === undefined ? parent.cwd : (await this.browse(resolve(parent.cwd ?? row.cwd, input.cwd))).path;
    if (input.prompt !== undefined && (!input.prompt.trim() || input.prompt.length > 100000)) throw invalid("Invalid initial prompt");
    const fingerprint = JSON.stringify(input);
    const id = await h.commit(async (tx) => {
      const receipts = await tx.doc(PeerReceipts, source.c.id);
      const previous = receipts.items[input.key];
      if (previous) {
        if (previous.input !== fingerprint) throw invalid("Incompatible peer receipt reuse");
        return previous.id as ConversationId;
      }
      const policy = await tx.doc(AgentPolicy, source.c.id);
      const original = await tx.doc(AgentDoc, source.c.id);
      if (policy.readOnly || (Array.isArray(original.tools) ? !original.tools.includes("start_agent") : original.tools?.remove.includes("start_agent"))) throw invalid("Peer creation is not permitted");
      const peer = await tx.createConversation({ ownership: { kind: "ownerless" } });
      await configureAgent(tx, peer.id, { model, cwd, thinkingLevel: parent.thinkingLevel, extensions: [CodingTools] });
      const state = await tx.doc(AgentDoc, peer.id);
      state.tools = original.tools === undefined ? undefined : JSON.parse(JSON.stringify(original.tools));
      const targetPolicy = await tx.doc(AgentPolicy, peer.id);
      targetPolicy.readOnly = policy.readOnly;
      await reconcileAgentTools(tx, peer.id, this.writerNames(this.opened.get(row.id)!.packs));
      receipts.items[input.key] = { input: fingerprint, id: Number(peer.id) };
      return peer.id;
    }, ctx);
    const c = await h.conversation(id, ctx);
    if (!c) throw invalid("Persistent peer is missing");
    this.conversationHomes.set(c, h);
    if (input.name) this.setAgentName(row, Number(id), input.name);
    this.notify();
    const submission = input.prompt === undefined ? undefined : await this.send(c, { content: input.prompt, requestId: `peer:${input.from}:${input.key}` });
    return { agentId: Number(id), status: submission ? "accepted" : "idle", submissionId: submission?.id };
  }

  async createAgent(row: SessionRow, body: { from?: unknown; name?: unknown }) {
    const h = this.harness(row);
    const source = await this.resolveAgent(row.id, String(body.from ?? 1));
    const agent = await source.c.agent(ctx);
    const managed = await this.managedPolicy(h, source.c.id);
    const other = await h.createConversation(
      {
        ownership: { kind: "ownerless" },
        agent: {
          model: agent.model,
          cwd: managed ? row.cwd : agent.cwd,
          thinkingLevel: agent.thinkingLevel,
          instructions: agent.instructions,
          extensions: [CodingTools],
        },
      },
      ctx,
    );
    if (typeof body.name === "string" && body.name.trim()) this.setAgentName(row, other.id as number, body.name);
    this.notify();
    return this.agentSummary(row, other);
  }

  async fork(row: SessionRow, c: Conversation, body: { entryId?: unknown; name?: unknown }) {
    const at = Number(body.entryId);
    if (!Number.isSafeInteger(at)) throw invalid("entryId is required");
    if (body.name !== undefined && typeof body.name !== "string") throw invalid("Invalid fork name");
    const fork = await c.fork(at as EntryId, { ownership: { kind: "ownerless" } }, ctx);
    const agent = await fork.agent(ctx);
    const managed = await this.managedPolicy(this.harness(row), c.id);
    const required = new Set([...(managed?.policy.requiredExtensions ?? []),
      ...[...(this.opened.get(row.id)?.packs.bundles.values() ?? [])].flatMap((bundle) => bundle.extensions.filter((member) => member.selection === "managed").map(({ extension }) => extension.name))]);
    await fork.configure({
      model: this.routedModel(agent.model),
      ...(managed ? {
        cwd: row.cwd,
        extensions: agent.extensions.filter((extension) => !required.has(extension.name)),
      } : {}),
    }, ctx);
    if (typeof body.name === "string" && body.name.trim()) this.setAgentName(row, fork.id as number, body.name);
    this.notify();
    return this.agentSummary(row, fork);
  }

  async configure(row: SessionRow, c: Conversation, body: Record<string, unknown>) {
    const model = body.model === undefined ? undefined : this.validateModel(body.model);
    if (body.thinkingLevel !== undefined && !THINKING_LEVELS.includes(body.thinkingLevel as ThinkingLevel))
      throw invalid("Invalid thinking level");
    if (body.maxTurns !== undefined && body.maxTurns !== null &&
      (typeof body.maxTurns !== "number" || !Number.isSafeInteger(body.maxTurns) || body.maxTurns < 1))
      throw invalid("maxTurns must be an integer of at least 1 or null");
    let cwd: string | undefined;
    if (body.cwd !== undefined) {
      if ((await this.managedPolicy(this.harness(row), c.id))?.policy.lockCwd)
        throw invalid("This managed agent must remain in its assigned working directory");
      if (typeof body.cwd !== "string") throw invalid("cwd must be a string");
      cwd = (await this.browse(body.cwd)).path;
    }
    if (body.readOnly !== undefined && typeof body.readOnly !== "boolean") throw invalid("readOnly must be a boolean");
    const maxTurns = typeof body.maxTurns === "number" || body.maxTurns === null ? body.maxTurns : undefined;
    const writers = this.writerNames(this.opened.get(row.id)!.packs);
    await c.commit(async (tx) => {
      await configureAgent(tx, c.id, {
        ...(body.readOnly === false ? { tools: null } : {}),
        ...(model ? { model } : {}),
        ...(body.thinkingLevel ? { thinkingLevel: body.thinkingLevel as ThinkingLevel } : {}),
        ...(typeof body.instructions === "string" ? { instructions: body.instructions.slice(0, 12000) } : {}),
        ...(cwd ? { cwd } : {}),
        ...(maxTurns !== undefined ? { maxTurns } : {}),
      });
      await reconcileAgentTools(tx, c.id, writers, body.readOnly as boolean | undefined);
    }, ctx);
    if (model && (c.id as number) === 1)
      this.catalog.prepare("UPDATE sessions SET model=?,provider=? WHERE id=?").run(model.modelId, model.provider, row.id);
    // Thresholds are shared by the session's agents; refit them when this model's window is too small for them.
    const window = model ? this.windowOf(model.modelId) : 0;
    if (window && !compactionFits(window, this.compactionOf(row.id))) {
      const fitted = defaultCompaction(window);
      this.setCompaction(row, { reserveTokens: fitted.reserveTokens, backgroundTokens: fitted.backgroundTokens });
    }
    this.notify();
    return (await this.agentDetail(row, c)).config;
  }
  async continue(c: Conversation, requestId: unknown) {
    if (typeof requestId !== "string" || !requestId || requestId.length > 128)
      throw invalid("requestId is required (≤128 chars) so retries never submit twice");
    const submission = await c.submit({ type: "continue", requestId }, ctx);
    return { submissionId: submission.id as number, status: "queued" as const };
  }


  async send(c: Conversation, body: Record<string, unknown>) {
    if (typeof body.content !== "string" || !body.content.trim() || body.content.length > 100000)
      throw invalid("content must be a message under 100,000 characters");
    const whenBusy = (body.whenBusy ?? "followUp") as WhenBusy;
    if (!["steer", "followUp", "reject"].includes(whenBusy)) throw invalid("whenBusy must be followUp, steer or reject");
    if (typeof body.requestId !== "string" || !body.requestId || body.requestId.length > 128)
      throw invalid("requestId is required (≤128 chars) so retries never submit twice");
    const harness = this.conversationHomes.get(c);
    const managed = harness ? await this.managedPolicy(harness, c.id) : undefined;
    if (managed && !this.packs.isActive(managed.packId)) {
      const existing = await harness!.commit((tx) => tx.submissionByRequest(c.id, body.requestId as string), ctx);
      if (existing) {
        const submission = await harness!.submission(existing.id, ctx);
        if (submission) return submission;
      }
      throw invalid(`Pack ${managed.packId} is not accepting new managed-agent work`);
    }
    return c.submit({ type: "input", content: body.content, requestId: body.requestId, whenBusy }, ctx);
  }

  async settled(h: Harness, submissionId: number, waitMs = 0, signal?: AbortSignal): Promise<SendResult> {
    const submission = await h.submission(submissionId as SubmissionId, ctx);
    if (!submission) throw notFound(`No submission ${submissionId}`);
    let record = await submission.status(ctx);
    if (waitMs > 0 && record.status !== "done" && record.status !== "unanswered") {
      const timeout = AbortSignal.timeout(Math.min(waitMs, 300_000));
      const stop = signal ? AbortSignal.any([timeout, signal]) : timeout;
      try {
        record = await submission.wait(withAbortSignal(stop, ctx));
      } catch (e) {
        if (!stop.aborted) throw e;
      }
    }
    if (record.status === "done" && record.answer !== undefined) {
      const entry = await h.commit((tx) => tx.entry(record.answer as EntryId), ctx);
      const text = (entry?.model ?? []).map((m) => messageText(m as never)).join("").trim();
      return { submissionId, status: "done", answer: { entryId: record.answer as number, text } };
    }
    if (record.status === "unanswered") return { submissionId, status: "unanswered", reason: record.reason };
    return { submissionId, status: record.status === "queued" ? "queued" : "pending" };
  }

  async abort(c: Conversation, background: boolean) {
    await c.abort(ctx, { background });
    return { ok: true as const };
  }

  async withdraw(h: Harness, c: Conversation, submissionId: number) {
    return { status: await h.abortSubmission(submissionId as SubmissionId, ctx, c.id) };
  }

  async compact(c: Conversation, instructions?: unknown) {
    return { taskId: (await c.compact(typeof instructions === "string" && instructions.trim() ? instructions : undefined, ctx)) as number };
  }

  async reset(c: Conversation, note?: unknown) {
    await c.reset(typeof note === "string" && note.trim() ? note : undefined, ctx);
    return { ok: true as const };
  }

  async tasks(h: Harness, status: string, limit: number): Promise<TaskOutcome[]> {
    const items = await h.commit(async (tx) => {
      let page = await tx.scanTasks({}, 500);
      let all = [...page.items];
      while (page.next) {
        page = await tx.scanTasks({}, 500, page.next);
        all = [...all, ...page.items].slice(-2000);
      }
      return all;
    }, ctx);
    const wanted = items.filter((t) =>
      status === "terminal" ? t.state.status === "terminal" : t.state.status !== "terminal",
    );
    return wanted.slice(-Math.min(Math.max(limit, 1), 200)).reverse().map((t) => ({
      id: t.id as number,
      kind: (t as { kind?: string }).kind ?? (t as { definition?: string }).definition ?? "task",
      conversationId: (t as { conversationId?: number }).conversationId,
      state: JSON.parse(JSON.stringify(t.state)),
    }));
  }

  async abortTask(h: Harness, taskId: number) {
    const task = await h.getTask(taskId as TaskId, ctx);
    if (!task) throw notFound(`No task ${taskId}`);
    return { status: await h.abortTask(task.id, ctx) };
  }

  async inspect(h: Harness) {
    return h.inspect(ctx);
  }

  async entries(c: Conversation, cursor: string | undefined, limit: number): Promise<Page<WireEntry>> {
    const page = await c.entries({}, Math.min(Math.max(limit, 1), 2000), decodeCursor(cursor), ctx);
    return { items: page.items as unknown as WireEntry[], next: encodeCursor(page.next) };
  }

  async activeEntries(c: Conversation): Promise<WireEntry[]> {
    return (await c.context(ctx)).entries.map((entry) => JSON.parse(JSON.stringify(entry)) as WireEntry);
  }

  async transcript(c: Conversation, format: string) {
    const items = toTranscript(await this.activeEntries(c));
    return format === "markdown" ? { format: "markdown", text: toMarkdown(items) } : { format: "json", items };
  }

  async preview(row: SessionRow, agentId: number) {
    const h = this.opened.get(row.id)?.harness;
    const c = h ? await h.conversation(agentId as ConversationId, ctx) : undefined;
    if (!c) return undefined;
    return lastAssistantText(await this.activeEntries(c))?.slice(0, 200);
  }

  async inbox(h: Harness, c: Conversation): Promise<InboxItem[]> {
    const doc = await h.snapshot(InboxDoc, c.id, ctx);
    return (doc?.items ?? []).map((item) => {
      if (item.mode === "write") return { id: item.id as number, mode: "write" as const, content: "Context update" };
      const content = item.content as unknown;
      const text =
        typeof content === "string"
          ? content
          : Array.isArray(content)
            ? content.map((b: { type?: string; text?: string }) => (b.type === "text" ? b.text : "")).join("")
            : undefined;
      return { id: item.id as number, mode: item.mode, content: text };
    });
  }

  agentDocKinds(h: Harness) {
    const opened = [...this.opened.values()].find((item) => item.harness === h);
    return [...AGENT_DOC_KINDS, ...[...(opened?.packs.bundles.values() ?? [])].flatMap((bundle) => bundle.documents.filter((doc) => doc.expose === "agent").map(({ token }) => token.definition.kind))];
  }

  async agentDoc(h: Harness, c: Conversation, kind: string) {
    const opened = [...this.opened.values()].find((item) => item.harness === h);
    const member = [...(opened?.packs.bundles.values() ?? [])].flatMap((bundle) => bundle.documents).find((doc) => doc.expose === "agent" && doc.token.definition.kind === kind);
    const token = (Object.hasOwn(AGENT_DOCS, kind) ? AGENT_DOCS[kind as keyof typeof AGENT_DOCS] : undefined) ?? member?.token;
    if (!token) throw notFound(`Unknown agent document ${kind}. Known: ${this.agentDocKinds(h).join(", ")}`);
    const value = token.definition.scope === "session" ? await h.snapshot(token as SessionDocToken<JsonObject>, ctx) : await h.snapshot(token as ConversationDocToken<JsonObject>, c.id, ctx);
    return JSON.parse(JSON.stringify(value ?? (kind === JOB_RUNS_DOC ? { counts: {}, items: {} } : {}))) as unknown;
  }

  async deviceDoc(kind: string) {
    if (kind !== "app.shared-state") throw notFound(`Unknown device document ${kind}`);
    const { value, revision } = await this.shared.snapshot();
    return { value, revision };
  }

  async usage(h: Harness): Promise<UsageTotals> {
    return JSON.parse(JSON.stringify(await h.usage(ctx))) as UsageTotals;
  }

  // ------------------------------------------------------------ custom extensions (per agent)

  async extensionsOf(row: SessionRow, c: Conversation): Promise<AgentExtensions> {
    const active = new Set((await c.agent(ctx)).extensions.map((e) => e.name));
    const opened = this.opened.get(row.id);
    const bundles = [...(opened?.packs.bundles.values() ?? [])];
    const infos = bundles.flatMap((bundle) => bundle.extensions.map((member) => ({ name: member.extension.name, title: member.title, description: member.description, packId: bundle.id })));
    // A checklist extension (system-prompts) declares its prompts; the pack also contributes the checklist document
    // whose stored state decides which prompts render, so decisions survive restarts and forks unchanged.
    const promptsMember = bundles.flatMap((bundle) => bundle.extensions).find((member) => member.prompts);
    const checklistToken = bundles.flatMap((bundle) => bundle.documents)
      .find((doc) => doc.token.definition.kind === "ext.system-prompts")?.token as ConversationDocToken<{ enabled?: string[] }> | undefined;
    const checked = checklistToken ? (await this.harness(row).snapshot(checklistToken, c.id, ctx))?.enabled : undefined;
    const defaultEnabled = promptsMember?.prompts?.length ? [promptsMember.prompts[0].id] : [];
    return {
      builtIn: [...active].filter((name) => !infos.some((info) => info.name === name)),
      extensions: infos.map((info) => ({
        ...info,
        enabled: active.has(info.name),
        ...(promptsMember && info.name === promptsMember.extension.name
          ? { prompts: promptsMember.prompts!.map(({ id, title, description, text }) => ({ id, title, description, text, enabled: (checked ?? defaultEnabled).includes(id) })) }
          : {}),
      })),
      packs: [...this.packs.list()].map((pack) => {
        const names = opened?.packs.bundles.get(pack.id)?.extensions.filter((member) => member.selection === "optional").map(({ extension }) => extension.name) ?? pack.components.extensions.map((extension) => extension.id);
        const enabled = names.filter((name) => active.has(name)).length;
        return {
          id: pack.id,
          version: pack.version,
          active: names.length > 0 && enabled === names.length,
          partial: enabled > 0 && enabled < names.length,
        };
      }),
    };
  }

  async setPack(row: SessionRow, c: Conversation, id: string, enabled: unknown) {
    if (typeof enabled !== "boolean") throw invalid("enabled must be a boolean");
    const names = !enabled ? [] :
      this.opened.get(row.id)?.packs.bundles.get(id)?.extensions.filter((member) => member.selection === "optional").map(({ extension }) => extension.name);
    if (!names) throw invalid(`Unknown or unloaded pack ${id}`);
    await this.selectPackExtensions(row, c, id, enabled ? names : []);
    this.notify();
    return this.extensionsOf(row, c);
  }
  /** Replace only this pack's optional selection, atomically; every other ownership boundary is preserved. */
  async selectPackExtensions(row: SessionRow, c: Conversation, id: string, names: readonly string[], receiptKey?: string) {
    const opened = this.opened.get(row.id);
    if (!opened) throw new ApiFault("unavailable", "Session is not open");
    const members = opened.packs.bundles.get(id)?.extensions;
    const installed = this.packs.list().find((pack) => pack.id === id);
    if (!members && (!installed || names.length)) throw invalid(`Unknown or unloaded pack ${id}`);
    if (names.length && !this.packs.isActive(id)) throw invalid(`Pack ${id} is not accepting new selections`);
    const saved = (await opened.harness.snapshot(PackMembers, ctx))?.items[id];
    const available = new Set(members ? members.filter((member) => member.selection === "optional").map((member) => member.extension.name) : []);
    if (new Set(names).size !== names.length || names.some((name) => !available.has(name))) throw invalid("Selection must name only this pack's optional extensions");
    const optional = new Set([...available, ...(saved?.optional ?? (members ? [] : [...installed!.components.extensions.map((member) => member.id), `${id}.tools`]))]);
    const required = new Set((await this.managedPolicy(this.harness(row), c.id))?.policy.requiredExtensions ?? []);
    for (const name of required) optional.delete(name);
    names = names.filter((name) => !required.has(name));
    await c.commit(async (tx) => {
      const receipts = receiptKey ? await tx.doc(PackSelections, c.id) : undefined;
      if (receiptKey && receipts?.receipts[receiptKey]) return;
      const state = await tx.doc(AgentDoc, c.id);
      if (Array.isArray(state.extensions)) state.extensions = [...state.extensions.filter((name) => !optional.has(name)), ...names];
      else {
        const add = state.extensions?.add ?? [], remove = state.extensions?.remove ?? [];
        state.extensions = {
          add: [...add.filter((name) => !optional.has(name)), ...names],
          remove: [...remove.filter((name) => !optional.has(name)), ...[...optional.keys()].filter((name) => !names.includes(name))],
        };
      }
      if (receiptKey && receipts) receipts.receipts[receiptKey] = true;
    }, ctx);
    this.notify();
  }


  /** `{name, enabled}` edits the agent's extension selection; `{prompt, enabled}` edits its prompt checklist. */
  async setExtension(row: SessionRow, c: Conversation, body: Record<string, unknown>) {
    if (typeof body.enabled !== "boolean") throw invalid("enabled must be a boolean");
    const enabled = body.enabled;
    if (typeof body.name === "string") {
      const extension = this.opened.get(row.id)?.extensions[body.name];
      const opened = this.opened.get(row.id);
      const owner = [...(opened?.packs.bundles.values() ?? [])].find((bundle) => bundle.extensions.some((member) => member.extension.name === body.name));
      const member = owner?.extensions.find((member) => member.extension.name === body.name);
      const managed = await this.managedPolicy(this.harness(row), c.id);
      if (member?.selection === "managed" && (!enabled || !managed?.policy.requiredExtensions?.includes(body.name)))
        throw invalid("This extension is assigned only by its managing pack");
      if (!enabled && managed?.policy.requiredExtensions?.includes(body.name)) throw invalid("A managed agent requires this extension");
      if (enabled && owner && !this.packs.isActive(owner.id)) throw invalid(`Pack ${owner.id} is not accepting new selections`);
      if (!extension)
        throw invalid(`Unknown extension ${body.name}. Known: ${Object.keys(this.opened.get(row.id)?.extensions ?? {}).join(", ")}`);
      const others = (await c.agent(ctx)).extensions.filter((e) => e.name !== extension.name);
      const next = enabled ? [...others, extension] : others;
      await c.configure({ extensions: next }, ctx);
    } else if (typeof body.prompt === "string") {
      const prompt = body.prompt;
      // The checklist and its prompt list come from the installed pack that contributes system-prompts.
      const opened = this.opened.get(row.id);
      const bundles = [...(opened?.packs.bundles.values() ?? [])];
      const promptsMember = bundles.flatMap((bundle) => bundle.extensions).find((member) => member.prompts);
      const prompts = promptsMember?.prompts ?? [];
      if (!prompts.some((p) => p.id === prompt)) throw invalid(`Unknown prompt ${prompt}. Known: ${prompts.map((p) => p.id).join(", ")}`);
      const token = bundles.flatMap((bundle) => bundle.documents)
        .find((doc) => doc.token.definition.kind === "ext.system-prompts")?.token as ConversationDocToken<{ enabled: string[] }> | undefined;
      if (!token) throw invalid("No installed pack provides the prompt checklist");
      await c.commit(async (tx) => {
        const doc = await tx.doc(token, c.id);
        const next = new Set(doc.enabled);
        if (enabled) next.add(prompt);
        else next.delete(prompt);
        doc.enabled = prompts.map((p) => p.id).filter((id) => next.has(id));
      }, ctx);
    } else throw invalid("name or prompt is required");
    this.notify();
    return this.extensionsOf(row, c);
  }

  // ------------------------------------------------------------ compaction settings (per session)

  private windowOf(modelId: string) {
    return this.modelList.find((m) => m.id === modelId)?.contextWindow ?? 0;
  }

  /** Saved thresholds, or the defaults for the session model's window (200k background, 250k wait when it fits). */
  compactionOf(sessionId: string): CompactionSettings {
    if (!this.compactions.has(sessionId)) {
      const row = this.catalog.prepare("SELECT settings FROM session_compaction WHERE sessionId=?").get(sessionId) as
        | { settings: string }
        | undefined;
      this.compactions.set(sessionId, row ? (JSON.parse(row.settings) as Partial<CompactionSettings>) : null);
    }
    const saved = this.compactions.get(sessionId);
    if (saved) return { ...DEFAULT_COMPACTION, ...saved };
    const session = this.catalog.prepare("SELECT model FROM sessions WHERE id=?").get(sessionId) as { model: string } | undefined;
    return defaultCompaction(this.windowOf(session?.model ?? ""));
  }

  /** Validate and store new thresholds; pi-durable reads them at its next use, so they apply from the next request. */
  setCompaction(row: SessionRow, body: Record<string, unknown>): CompactionSettings {
    const next = this.compactionOf(row.id);
    const int = (key: "reserveTokens" | "backgroundTokens" | "keepRecentTokens", min: number, max: number) => {
      if (body[key] === undefined) return;
      const n = Number(body[key]);
      if (!Number.isInteger(n) || n < min || n > max) throw invalid(`${key} must be an integer from ${min} to ${max}`);
      next[key] = n;
    };
    if (body.enabled !== undefined) {
      if (typeof body.enabled !== "boolean") throw invalid("enabled must be a boolean");
      next.enabled = body.enabled;
    }
    int("reserveTokens", 1024, 1_000_000);
    int("backgroundTokens", 0, 1_000_000);
    int("keepRecentTokens", 500, 200_000);
    this.catalog
      .prepare("INSERT INTO session_compaction VALUES(?,?) ON CONFLICT(sessionId) DO UPDATE SET settings=excluded.settings")
      .run(row.id, JSON.stringify(next));
    this.compactions.set(row.id, next);
    this.notify();
    return { ...next };
  }

  /** Name every pi.tool task by its tool and every job run by its title, so a task list reads like the transcript. */
  async labelTasks(h: Harness, nodes: TaskNode[]): Promise<TaskNode[]> {
    let labels = this.taskLabels.get(h);
    if (!labels) {
      labels = new Map();
      this.taskLabels.set(h, labels);
    }
    const cache = labels;
    return Promise.all(
      nodes.map(async (node) => {
        const key = node.id;
        let known = cache.get(key);
        if (!known) {
          known = await this.taskLabel(h, node).catch(() => undefined);
          if (!known) return node;
          cache.set(key, known);
          if (cache.size > 5000) cache.delete(cache.keys().next().value!);
        }
        return { ...node, ...known };
      }),
    );
  }

  private async taskLabel(h: Harness, node: TaskNode): Promise<{ label?: string; callId?: string } | undefined> {
    const run = (await h.snapshot(JobRuns, node.conversationId as ConversationId, ctx))?.items[String(node.id)];
    if (run) return { label: `${run.title} #${run.run}` };
    if (node.kind !== "pi.tool") return undefined;
    const task = await h.getTask(node.id as TaskId, ctx);
    const input = task?.input as { assistant?: number; callId?: string } | undefined;
    if (!input?.callId || input.assistant === undefined) return undefined;
    const entry = await h.commit((tx) => tx.entry(input.assistant as EntryId), ctx);
    for (const m of (entry?.model ?? []) as unknown as { role: string; content?: { type: string; id?: string; name?: string }[] }[])
      for (const b of m.role === "assistant" ? (m.content ?? []) : [])
        if (b.type === "toolCall" && b.id === input.callId) return { label: b.name, callId: input.callId };
    return { callId: input.callId };
  }

  // ------------------------------------------------------------ tree

  sessionSummaryBase(row: SessionRow) {
    return {
      id: row.id,
      name: row.name,
      cwd: row.cwd,
      model: row.model,
      createdAt: row.createdAt,
      dbPath: row.dbPath,
      compaction: this.compactionOf(row.id),
    };
  }

  async sessionSummary(row: SessionRow): Promise<SessionSummary> {
    if (!this.opened.has(row.id))
      return { ...this.sessionSummaryBase(row), busy: false, agents: [], error: this.errors.get(row.id) ?? "Session unavailable" };
    const agents = await this.agents(row);
    const notices = this.packNoticesFor(row.id);
    return { ...this.sessionSummaryBase(row), busy: agents.some((a) => a.busy), agents, ...(notices.length ? { notices } : {}), ...(this.recoveryHeld ? { error: this.errors.get(row.id) ?? "Session recovery is paused" } : {}) };
  }

  async tree(): Promise<DeviceTree> {
    const sessions = await Promise.all(this.list().map((row) => this.sessionSummary(row)));
    return { uid: this.uid, name: this.name, sessions, at: Date.now() };
  }

  // -------------------------------------------------------------- shared state

  async updateState(c: Conversation, body: Record<string, unknown>) {
    if (body.expectedRevision !== undefined &&
        (typeof body.expectedRevision !== "number" || !Number.isSafeInteger(body.expectedRevision) || body.expectedRevision < 0))
      throw invalid("expectedRevision must be a non-negative safe integer");
    let change = body as unknown as StateChange;
    if (body.operation === undefined) {
      const { value } = await this.shared.snapshot();
      if (typeof body.goal === "string")
        change = { operation: Object.hasOwn(value, "goal") ? "update" : "create", path: "/goal", value: body.goal };
      else if (body.increment === true) change = { operation: "increment", path: "/counter", value: 1 };
      else if (typeof body.note === "string") change = { operation: "create", path: "/notes/-", value: body.note };
      else throw invalid("A state operation is required");
    }
    await this.shared.change(
      change,
      undefined,
      typeof body.expectedRevision === "number" ? body.expectedRevision : undefined,
    );
    await c.commit(
      (tx) =>
        tx.appendEntry(c.id, {
          kind: "demo.state-change",
          data: { text: `Shared App State: ${change.operation} ${change.path || "/"}` },
        }),
      ctx,
    );
    return { ok: true as const, ...(await this.deviceDoc("app.shared-state")) };
  }

  /** Start a durable job from a client: the conversation owns the run, and a transcript entry anchors its card. */
  async startJob(row: SessionRow, h: Harness, c: Conversation, body: Record<string, unknown>) {
    const jobs = this.opened.get(row.id)?.jobs;
    if (!jobs) throw new ApiFault("unavailable", "Session is not open");
    const def = typeof body.job === "string" ? jobs.defs.find((item) => item.id === body.job) : undefined;
    if (!def) throw invalid(`job must be one of ${jobs.defs.map((d) => d.id).join(", ")}`);
    let input;
    try {
      input = resolveJobInput(def, body.input ?? {});
    } catch (e) {
      throw invalid((e as Error).message);
    }
    const taskId = await c.commit(async (tx) => {
      const id = await jobs.start(tx, c.id, { def, input, startedBy: "you", now: Date.now() });
      await tx.appendEntry(c.id, { kind: "demo.job", data: { taskId: id as number, job: def.id, text: `Started ${def.title}` } });
      return id;
    }, ctx);
    h.resume();
    return { taskId: taskId as number };
  }

  async approveJob(c: Conversation, taskId: number, approved: unknown) {
    if (typeof approved !== "boolean") throw invalid("approved must be a boolean");
    await c.commit(async (tx) => {
      const run = (await tx.doc(JobRuns, c.id)).items[String(taskId)];
      if (!run || run.approval !== "pending") throw new ApiFault("conflict", "No pending approval for that run");
      run.approval = approved ? "approved" : "declined";
    }, ctx);
    return { ok: true as const };
  }

  // ------------------------------------------------------------ idempotency

  replay(key: string, route: string) {
    const row = this.catalog.prepare("SELECT * FROM requests WHERE key=?").get(key) as
      | { route: string; status: number; body: string }
      | undefined;
    if (!row) return undefined;
    if (row.route !== route) throw invalid("Idempotency-Key was already used for a different request");
    return { status: row.status, body: JSON.parse(row.body) as unknown };
  }

  remember(key: string, route: string, status: number, body: unknown) {
    this.catalog
      .prepare("INSERT OR IGNORE INTO requests VALUES(?,?,?,?,?)")
      .run(key, route, status, JSON.stringify(body), Date.now());
  }

  // ------------------------------------------------------------ lifecycle

  async close() {
    if (this.closing) return;
    this.closing = true;
    await this.sessionOperation;
    await Promise.allSettled([...this.packStartRequests.values()].map(({ promise }) => promise));
    await Promise.allSettled(this.serviceLoads.values());
    const errors: unknown[] = [];
    try { await this.packWorkflow.close(); } catch (error) { errors.push(error); }
    try { await this.packs.quiesce(); } catch (error) { errors.push(error); }
    for (const { harness, unlock, unsubscribe } of this.opened.values()) {
      unsubscribe();
      try { await harness.close(ctx); } catch (error) { errors.push(error); } finally { unlock(); }
    }
    this.opened.clear();
    this.artifactStores.clear();
    for (const id of this.services.keys()) {
      try { await this.closePackServices(id); } catch (error) { errors.push(error); }
    }
    try { await this.packs.close(); } catch (error) { errors.push(error); }
    try { await this.shared?.close(); } catch (error) { errors.push(error); }
    this.unlockShared?.();
    try { this.operatorInputs.close(); } catch (error) { errors.push(error); }
    this.catalog.close();
    this.unlockCatalog();
    this.credentials.close();
    if (errors.length) throw new AggregateError(errors, "Fleet shutdown failed");
  }
}

export type { Resolved };
