import { isArtifactId, type ArtifactMetadata, type OpenArtifactOptions } from "./artifacts.js";
import type { JobDef, JobInputValue, JobRun } from "./jobs.js";
import type { PackDecisionInput, PackProposal, PackProposalInput, PackValidation } from "./pack-workflow.js";
import type {
  AgentConfig,
  AgentConfigPatch,
  AgentDetail,
  AgentExtensions,
  AgentSummary,
  CompactionSettings,
  CreateAgentBody,
  CreateSessionBody,
  EnsureProactiveAgentBody,
  DeviceInfo,
  DeviceTree,
  DirListing,
  ErrorCode,
  ForkBody,
  Frame,
  Page,
  ProactiveEvent,
  ProactiveLogEntry,
  ProactiveIncident,
  ProactiveReview,
  ProactiveState,
  SendResult,
  SessionSummary,
  TaskOutcome,
  WhenBusy,
  WireEntry,
} from "./api.js";
import { readPackUpgradeDrainTimeoutMs, type InstalledPack } from "./packs.js";
import { DpiError } from "./errors.js";
import { readSse } from "./sse.js";

export interface RequestOptions {
  signal?: AbortSignal;
  timeoutMs?: number;
  idempotencyKey?: string;
}

const enc = encodeURIComponent;
const newId = (): string =>
  globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`;

/**
 * Typed client for one Fleet backend. Works in browsers and Node (fetch + streams).
 * `token` is optional: Fleet web injects it, so browsers never hold one.
 */
export class DpiClient {
  readonly baseUrl: string;
  constructor(
    baseUrl: string,
    private readonly token?: string,
  ) {
    this.baseUrl = baseUrl.replace(/\/+$/, "");
  }

  private headers(json: boolean, extra: Record<string, string> = {}) {
    return {
      ...(this.token ? { authorization: `Bearer ${this.token}`, "x-fleet-token": this.token } : {}),
      ...(json ? { "content-type": "application/json" } : {}),
      ...extra,
    };
  }

  async request<T>(
    method: string,
    path: string,
    body?: unknown,
    options: RequestOptions = {},
  ): Promise<T> {
    const timeout = AbortSignal.timeout(options.timeoutMs ?? 20_000);
    const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout;
    let response: Response;
    try {
      response = await fetch(this.baseUrl + path, {
        method,
        signal,
        headers: this.headers(
          body !== undefined,
          options.idempotencyKey ? { "idempotency-key": options.idempotencyKey } : {},
        ),
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch (cause) {
      if (options.signal?.aborted) throw cause;
      throw new DpiError("offline", `Cannot reach ${this.baseUrl}`, 0, { cause });
    }
    const text = await response.text();
    let data: unknown;
    try {
      data = text ? JSON.parse(text) : undefined;
    } catch {
      data = undefined;
    }
    if (!response.ok) {
      const error = (data as { error?: { code?: ErrorCode; message?: string } } | undefined)?.error;
      const code: ErrorCode =
        error?.code ??
        (response.status === 401 ? "unauthorized" : response.status === 404 ? "not_found" : "internal");
      throw new DpiError(code, error?.message ?? `${response.status} ${response.statusText}`, response.status);
    }
    return data as T;
  }

  /** Authenticated binary response. Its body stays a cancellable, backpressured stream. */
  async openArtifactContent(path: string, options: OpenArtifactOptions = {}): Promise<Response> {
    try {
      return await fetch(this.baseUrl + path, {
        method: options.method ?? "GET",
        redirect: "error",
        signal: options.signal,
        headers: this.headers(false, {
          ...(options.range ? { range: options.range } : {}),
          ...(options.ifRange ? { "if-range": options.ifRange } : {}),
        }),
      });
    } catch (cause) {
      if (options.signal?.aborted) throw cause;
      throw new DpiError("offline", `Cannot reach ${this.baseUrl}`, 0, { cause });
    }
  }

  /** Open one SSE stream and yield its frames until it ends. Throws `DpiError` on failure. */
  async *stream(path: string, signal: AbortSignal, idleMs?: number): AsyncGenerator<Frame> {
    let response: Response;
    try {
      response = await fetch(this.baseUrl + path, {
        headers: { ...this.headers(false), accept: "text/event-stream" },
        signal,
      });
    } catch (cause) {
      if (signal.aborted) return;
      throw new DpiError("offline", `Cannot reach ${this.baseUrl}`, 0, { cause });
    }
    if (!response.ok || !response.body) {
      const body = (await response.json().catch(() => undefined)) as
        | { error?: { code?: ErrorCode; message?: string } }
        | undefined;
      const code: ErrorCode =
        body?.error?.code ?? (response.status === 401 ? "unauthorized" : "unavailable");
      throw new DpiError(code, body?.error?.message ?? `Stream failed (${response.status})`, response.status);
    }
    try {
      for await (const message of readSse(response.body, idleMs)) yield JSON.parse(message.data) as Frame;
    } catch (error) {
      if (signal.aborted) return;
      throw error;
    }
  }

  // ------------------------------------------------------------ device
  device(options?: RequestOptions) {
    return this.request<DeviceInfo>("GET", "/v1/device", undefined, options);
  }
  tree() {
    return this.request<DeviceTree>("GET", "/v1/tree");
  }
  dirs(path = "") {
    return this.request<DirListing>("GET", `/v1/fs/dirs?path=${enc(path)}`);
  }
  deviceDoc<T = unknown>(kind: string) {
    return this.request<{ kind: string; value: T; revision?: number }>("GET", `/v1/docs/${enc(kind)}`);
  }
  deviceEvents(signal: AbortSignal, docs: string[] = []) {
    return this.stream(`/v1/events${docs.length ? `?docs=${docs.map(enc).join(",")}` : ""}`, signal);
  }
  packs(options?: RequestOptions) {
    return this.request<InstalledPack[]>("GET", "/v1/packs", undefined, options);
  }
  async installPack(archive: Uint8Array, options: RequestOptions & { refresh?: boolean } = {}) {
    if (archive.byteLength > 64 * 1024 * 1024) throw new DpiError("invalid", "Pack archive exceeds 64 MiB", 400);
    // Give the backend room to drain live work (bounded by FLEET_PACK_UPGRADE_DRAIN_TIMEOUT_MS on the core)
    // plus settle margin, so a slow drain does not abort the request client-side (#166).
    const drainTimeoutMs = readPackUpgradeDrainTimeoutMs();
    const timeout = AbortSignal.timeout(options.timeoutMs ??
      (options.refresh ? Math.max(660_000, drainTimeoutMs + 120_000) : 60_000));
    const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout;
    let response: Response;
    try {
      response = await fetch(`${this.baseUrl}/v1/packs/install${options.refresh ? "?refresh=1" : ""}`, {
        method: "POST", signal,
        headers: this.headers(false, { "content-type": "application/zip" }),
        body: archive as BodyInit,
      });
    } catch (cause) {
      if (options.signal?.aborted) throw cause;
      throw new DpiError("offline", `Cannot reach ${this.baseUrl}`, 0, { cause });
    }
    const data = await response.json().catch(() => undefined);
    if (!response.ok) {
      const error = (data as { error?: { code?: ErrorCode; message?: string } } | undefined)?.error;
      throw new DpiError(error?.code ?? "internal", error?.message ?? `${response.status} ${response.statusText}`, response.status);
    }
    return data as InstalledPack;
  }
  activatePack(id: string, options?: RequestOptions) {
    return this.request<{ id: string; active: true }>("POST", `/v1/packs/${enc(id)}/activate`, {}, options);
  }
  deactivatePack(id: string, options?: RequestOptions) {
    return this.request<{ id: string; active: boolean }>("POST", `/v1/packs/${enc(id)}/deactivate`, {}, options);
  }
  uninstallPack(id: string, options?: RequestOptions) {
    return this.request<{ id: string; uninstalled: true }>("DELETE", `/v1/packs/${enc(id)}`, undefined, options);
  }
  packProposals(options?: RequestOptions) {
    return this.request<PackProposal[]>("GET", "/v1/packs/proposals", undefined, options);
  }
  packProposal(id: string, options?: RequestOptions) {
    return this.request<PackProposal>("GET", `/v1/packs/proposals/${enc(id)}`, undefined, options);
  }
  decidePackProposal(id: string, decision: PackDecisionInput, options: RequestOptions = {}) {
    return this.request<PackProposal>("POST", `/v1/packs/proposals/${enc(id)}/decision`, decision,
      { ...options, timeoutMs: options.timeoutMs ?? 300_000 });
  }
  cancelPackProposal(id: string, options?: RequestOptions) {
    return this.request<PackProposal>("POST", `/v1/packs/proposals/${enc(id)}/cancel`, {}, options);
  }


  // ------------------------------------------------------------ proactive operations pack
  proactiveState(options?: RequestOptions) {
    return this.request<ProactiveState>("GET", "/v1/proactive/state", undefined, options);
  }
  ingestProactiveLogs(entries: ProactiveLogEntry[], options?: RequestOptions) {
    return this.request<{ accepted: number }>("POST", "/v1/proactive/logs", { entries }, options);
  }
  setProactiveEnabled(enabled: boolean, options?: RequestOptions) {
    return this.request<{ enabled: boolean }>(
      "PATCH",
      "/v1/packs/proactive-ops",
      { enabled },
      options,
    );
  }
  decideProactiveIncident(
    id: string,
    decision: { approved: boolean; note?: string },
    options?: RequestOptions,
  ) {
    return this.request<{ ok: true }>(
      "POST",
      `/v1/proactive/incidents/${enc(id)}/decision`,
      decision,
      options,
    );
  }
  proactiveIncident(id: string, options?: RequestOptions) {
    return this.request<ProactiveIncident>("GET", `/v1/proactive/incidents/${enc(id)}`, undefined, options);
  }
  proactiveIncidentReview(id: string, options?: RequestOptions) {
    return this.request<ProactiveReview>(
      "GET",
      `/v1/proactive/incidents/${enc(id)}/review`,
      undefined,
      options,
    );
  }
  async *proactiveEvents(signal: AbortSignal): AsyncGenerator<ProactiveEvent> {
    let response: Response;
    try {
      response = await fetch(`${this.baseUrl}/v1/proactive/events`, {
        headers: { ...this.headers(false), accept: "text/event-stream" },
        signal,
      });
    } catch (cause) {
      if (signal.aborted) return;
      throw new DpiError("offline", `Cannot reach ${this.baseUrl}`, 0, { cause });
    }
    if (!response.ok || !response.body) {
      const body = (await response.json().catch(() => undefined)) as
        | { error?: { code?: ErrorCode; message?: string } }
        | undefined;
      const code: ErrorCode =
        body?.error?.code ?? (response.status === 401 ? "unauthorized" : "unavailable");
      throw new DpiError(code, body?.error?.message ?? `Stream failed (${response.status})`, response.status);
    }
    try {
      for await (const message of readSse(response.body)) {
        if (
          message.event === "snapshot" ||
          message.event === "log" ||
          message.event === "verdict" ||
          message.event === "incident"
        ) {
          yield { event: message.event, data: JSON.parse(message.data) } as ProactiveEvent;
        }
      }
    } catch (error) {
      if (signal.aborted) return;
      throw error;
    }
  }

  // ------------------------------------------------------------ sessions
  sessions() {
    return this.request<SessionSummary[]>("GET", "/v1/sessions");
  }
  createSession(body: CreateSessionBody, idempotencyKey = newId()) {
    return this.request<SessionSummary>("POST", "/v1/sessions", body, { idempotencyKey });
  }
  session(ref: string) {
    return new SessionHandle(this, ref);
  }
  agent(session: string, agent: string | number) {
    return new AgentHandle(this, session, String(agent));
  }
}

export class SessionHandle {
  constructor(
    readonly client: DpiClient,
    readonly ref: string,
  ) {}
  get base() {
    return `/v1/sessions/${enc(this.ref)}`;
  }
  get() {
    return this.client.request<SessionSummary>("GET", this.base);
  }
  rename(name: string) {
    return this.client.request<SessionSummary>("PATCH", this.base, { name });
  }
  archive() {
    return this.client.request<{ archived: string }>("DELETE", this.base);
  }
  agents(filter: "active" | "archived" | "all" = "active") {
    return this.client.request<AgentSummary[]>("GET", `${this.base}/agents?filter=${filter}`);
  }
  createAgent(body: CreateAgentBody = {}, idempotencyKey = newId()) {
    return this.client.request<AgentSummary>("POST", `${this.base}/agents`, body, { idempotencyKey });
  }
  ensureProactiveAgent(body: EnsureProactiveAgentBody, idempotencyKey = newId()) {
    return this.client.request<AgentSummary>("POST", `${this.base}/proactive/agents`, body, { idempotencyKey });
  }
  decideProactiveIncident(id: string, decision: { approved: boolean; note?: string }) {
    return this.client.request<ProactiveIncident>(
      "POST",
      `${this.base}/proactive/incidents/${enc(id)}/decision`,
      decision,
    );
  }
  tasks(status: "live" | "terminal" = "terminal", limit = 20) {
    return this.client.request<TaskOutcome[]>("GET", `${this.base}/tasks?status=${status}&limit=${limit}`);
  }
  abortTask(taskId: number) {
    return this.client.request<{ status: string }>("POST", `${this.base}/tasks/${taskId}/abort`, {});
  }
  inspect() {
    return this.client.request<unknown>("GET", `${this.base}/inspect`);
  }
  compaction() {
    return this.client.request<CompactionSettings>("GET", `${this.base}/compaction`);
  }
  /** Change the session's automatic compaction thresholds; they apply from the next request. */
  setCompaction(patch: Partial<CompactionSettings>) {
    return this.client.request<CompactionSettings>("PATCH", `${this.base}/compaction`, patch);
  }
  submission(id: number, waitMs = 0) {
    return this.client.request<SendResult>("GET", `${this.base}/submissions/${id}?waitMs=${waitMs}`, undefined, {
      timeoutMs: waitMs + 20_000,
    });
  }
  events(signal: AbortSignal) {
    return this.client.stream(`${this.base}/events`, signal);
  }
}

export class AgentHandle {
  constructor(
    readonly client: DpiClient,
    readonly session: string,
    readonly agent: string,
  ) {}
  get base() {
    return `/v1/sessions/${enc(this.session)}/agents/${enc(this.agent)}`;
  }
  get() {
    return this.client.request<AgentDetail>("GET", this.base);
  }
  rename(name: string) {
    return this.client.request<AgentSummary>("PATCH", this.base, { name });
  }
  /** Stop the agent's work and hide it from the default lists. Nothing is deleted. */
  archive() {
    return this.client.request<{ archived: number }>("POST", `${this.base}/archive`, {});
  }
  unarchive() {
    return this.client.request<{ unarchived: number }>("POST", `${this.base}/unarchive`, {});
  }
  send(content: string, whenBusy: WhenBusy = "followUp", requestId = newId(), waitMs?: number) {
    return this.client.request<SendResult>(
      "POST",
      `${this.base}/messages`,
      { content, whenBusy, requestId, waitMs },
      { timeoutMs: (waitMs ?? 0) + 20_000 },
    );
  }
  continue(requestId = newId()) {
    return this.client.request<SendResult>("POST", `${this.base}/continue`, { requestId });
  }

  withdraw(submissionId: number) {
    return this.client.request<{ status: string }>("DELETE", `${this.base}/inbox/${submissionId}`);
  }
  abort(background = false) {
    return this.client.request<{ ok: true }>("POST", `${this.base}/abort`, { background });
  }
  fork(body: ForkBody, idempotencyKey = newId()) {
    return this.client.request<AgentSummary>("POST", `${this.base}/fork`, body, { idempotencyKey });
  }
  config() {
    return this.client.request<AgentConfig>("GET", `${this.base}/config`);
  }
  configure(patch: AgentConfigPatch) {
    return this.client.request<AgentConfig>("PATCH", `${this.base}/config`, patch);
  }
  compact(instructions?: string) {
    return this.client.request<{ taskId: number }>("POST", `${this.base}/compact`, { instructions });
  }
  reset(note?: string) {
    return this.client.request<{ ok: true }>("POST", `${this.base}/reset`, { note });
  }
  entries(options: { scope?: "active" | "all"; cursor?: string; limit?: number } = {}) {
    const q = new URLSearchParams({
      scope: options.scope ?? "all",
      limit: String(options.limit ?? 500),
      ...(options.cursor ? { cursor: options.cursor } : {}),
    });
    return this.client.request<Page<WireEntry>>("GET", `${this.base}/entries?${q}`);
  }
  transcript(format: "json" | "markdown" = "json") {
    return this.client.request<{ format: string; text?: string; items?: unknown[] }>(
      "GET",
      `${this.base}/transcript?format=${format}`,
    );
  }
  artifact(id: string) {
    if (!isArtifactId(id)) throw new Error("Invalid artifact id");
    return this.client.request<ArtifactMetadata>("GET", `${this.base}/artifacts/${enc(id)}`);
  }
  /** Contains no token. Direct-core consumers must use openArtifact for authentication. */
  artifactContentUrl(id: string, options: { download?: boolean } = {}) {
    if (!isArtifactId(id)) throw new Error("Invalid artifact id");
    return `${this.client.baseUrl}${this.base}/artifacts/${enc(id)}/content${options.download ? "?download=1" : ""}`;
  }
  openArtifact(id: string, options: OpenArtifactOptions = {}): Promise<Response> {
    if (!isArtifactId(id)) throw new Error("Invalid artifact id");
    return this.client.openArtifactContent(
      `${this.base}/artifacts/${enc(id)}/content${options.download ? "?download=1" : ""}`, options,
    );
  }
  packAuthoringGuide(options?: RequestOptions) {
    return this.client.request<{ markdown: string }>("GET", `${this.base}/pack-authoring-guide`, undefined, options);
  }
  validatePack(path: string, runtime = true, options: RequestOptions = {}) {
    return this.client.request<PackValidation>("POST", `${this.base}/pack-validation`, { path, runtime },
      { ...options, timeoutMs: options.timeoutMs ?? 300_000 });
  }
  proposePack(input: PackProposalInput, options: RequestOptions = {}) {
    return this.client.request<PackProposal>("POST", `${this.base}/pack-proposals`, input,
      { ...options, idempotencyKey: options.idempotencyKey ?? newId(), timeoutMs: options.timeoutMs ?? 300_000 });
  }
  doc<T = unknown>(kind: string) {
    return this.client.request<{ kind: string; value: T }>("GET", `${this.base}/docs/${enc(kind)}`);
  }
  /** Durable runs of this agent, filtered: active (default), archived or all. */
  runs(filter: "active" | "archived" | "all" = "active") {
    return this.client.request<JobRun[]>("GET", `${this.base}/runs?filter=${filter}`);
  }
  /** Archive one durable run: stops its worker and hides the run. Nothing is deleted. */
  archiveRun(runId: number) {
    return this.client.request<{ archived: number }>("POST", `${this.base}/runs/${runId}/archive`, {});
  }
  /** Restore one durable run and its worker; independently archived descendants stay archived. */
  unarchiveRun(runId: number) {
    return this.client.request<{ unarchived: number }>("POST", `${this.base}/runs/${runId}/unarchive`, {});
  }
  extensions() {
    return this.client.request<AgentExtensions>("GET", `${this.base}/extensions`);
  }
  setExtension(patch: { name: string; enabled: boolean } | { prompt: string; enabled: boolean }) {
    return this.client.request<AgentExtensions>("PATCH", `${this.base}/extensions`, patch);
  }
  setPack(id: string, enabled: boolean) {
    return this.client.request<AgentExtensions>("PATCH", `${this.base}/packs/${enc(id)}`, { enabled });
  }
  jobs() {
    return this.client.request<JobDef[]>("GET", `${this.base}/jobs`);
  }
  startJob(job: string, input?: Record<string, JobInputValue>, idempotencyKey = newId()) {
    return this.client.request<{ taskId: number }>("POST", `${this.base}/jobs`, { job, input }, { idempotencyKey });
  }
  approveJob(taskId: number, approved: boolean) {
    return this.client.request<{ ok: true }>("POST", `${this.base}/jobs/${taskId}/approval`, { approved });
  }
  updateState<T = unknown>(body: unknown) {
    return this.client.request<T>("POST", `${this.base}/state`, body);
  }
  events(signal: AbortSignal, docs: string[] = []) {
    return this.client.stream(
      `${this.base}/events${docs.length ? `?docs=${docs.map(enc).join(",")}` : ""}`,
      signal,
    );
  }
}

export type ConnectionState = "connecting" | "live" | "offline" | "unauthorized" | "gone";

const sleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    if (signal.aborted) return resolve();
    const timer = setTimeout(resolve, ms);
    signal.addEventListener("abort", () => (clearTimeout(timer), resolve()), { once: true });
  });

/**
 * Keep one stream open: reconnect with backoff, and start every reconnect from the server's fresh
 * snapshot (streams never replay). Stops for good on `unauthorized` or `not_found`.
 */
export async function follow(
  open: (signal: AbortSignal) => AsyncIterable<Frame>,
  onFrame: (frame: Frame) => void,
  onState: (state: ConnectionState, error?: DpiError) => void,
  signal: AbortSignal,
) {
  let backoff = 1_000;
  while (!signal.aborted) {
    onState("connecting");
    try {
      for await (const frame of open(signal)) {
        if (frame.type === "hello") {
          backoff = 1_000;
          onState("live");
        }
        onFrame(frame);
      }
      if (signal.aborted) return;
      onFrame({ type: "disconnected", reason: "Stream ended" });
    } catch (error) {
      if (signal.aborted) return;
      const e =
        error instanceof DpiError ? error : new DpiError("offline", String((error as Error)?.message ?? error));
      onFrame({ type: "disconnected", reason: e.message });
      if (e.code === "unauthorized") return onState("unauthorized", e);
      if (e.code === "not_found") return onState("gone", e);
      onState("offline", e);
    }
    await sleep(backoff, signal);
    backoff = Math.min(backoff * 2, 15_000);
  }
}
