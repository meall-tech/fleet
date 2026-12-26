import { CodingTools } from "@earendil-works/pi-durable/tools";
import { EventEmitter } from "node:events";
import type { ChildProcess } from "node:child_process";
import { spawn } from "node:child_process";
import type { PackHost, PackSession } from "../../../apps/fleet-sdk/src/node/pack-host.js";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/chord/context";
import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { askJev, type JevCredentialResolver, type JevQuestion } from "./jev.js";
import { ApiFault, invalid, notFound } from "./errors.js";
import { migrateLegacyState } from "./migration.js";
import { DEFAULT_SETTINGS, parseStreamLine, toolAllowed, validateSettingsPatch, type WatcherSettings } from "./settings.js";
import { IncidentReviewCards, WatcherHarness, incidentPlaybook, type OpsIncident } from "./watcher-harness.js";

export type LogEntry = {
  insertId: string;
  timestamp: string;
  severity: string;
  resource: { type: string; labels: Record<string, string> };
  httpRequest?: { requestMethod?: string; requestUrl?: string; status?: number; latency?: string };
  jsonPayload?: Record<string, unknown> & { message?: string };
  labels?: Record<string, string>;
};
type Decision = "normal" | "suspicious" | "incident";
type Verdict = {
  logId: number;
  status: string;
  fingerprint: string;
  decision?: Decision;
  probability?: number;
  probabilities?: Record<string, number>;
  impact?: number;
  model?: string;
  error?: string;
  judgedAt: number;
};
type StreamRow = {
  id: number;
  ts: string;
  severity: string;
  service: string;
  revision: string;
  method: string | null;
  route: string | null;
  status: number | null;
  latencyMs: number | null;
  message: string;
  errorType: string | null;
  entry: LogEntry;
  verdict?: Verdict;
};
type Trigger = { fingerprint: string; decision: Decision; logIds: number[] };
type Ask = typeof askJev;
const SEVERITIES = new Set(["DEBUG", "INFO", "NOTICE", "WARNING", "ERROR", "CRITICAL"]);
const isObject = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
const clipped = (value: string, max: number) => value.length > max ? value.slice(0, max) : value;

export class FleetWatcher extends EventEmitter {
  private readonly db: DatabaseSync;
  private jevAvailable = false;
  private readonly ask: Ask;
  private readonly inflight = new Set<Promise<void>>();
  private readonly triggering = new Set<string>();
  private closedState = false;
  private admitting = true;
  private opsHarness?: WatcherHarness;
  private pollTimer?: NodeJS.Timeout;
  private demoTimer?: NodeJS.Timeout;
  private streamChild?: ChildProcess;
  private streamRestartTimer?: NodeJS.Timeout;
  private streamRestartAttempts = 0;
  private streamLines = 0;
  private streamEpoch = 0;
  private running = false;
  private cursor = 0;
  private activeJudgments = 0;
  private queue: StreamRow[] = [];
  private demoSequence = Date.now();

  private setting(key: string): string | undefined {
    return (this.db.prepare("SELECT value FROM settings WHERE key=?").get(key) as { value: string } | undefined)?.value;
  }
  private putSetting(key: string, value: string) {
    this.db.prepare("INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(key, value);
  }

  getSettings(): WatcherSettings {
    const read = <T>(key: string, fallback: T, parse: (value: string) => T): T => {
      const raw = this.setting(key);
      if (raw === undefined) return fallback;
      try { return parse(raw); } catch { return fallback; }
    };
    return {
      streamCommand: read("streamCommand", DEFAULT_SETTINGS.streamCommand, (value) => JSON.parse(value) as string | null),
      questions: read("questions", DEFAULT_SETTINGS.questions, (value) => JSON.parse(value)),
      provider: read("provider", DEFAULT_SETTINGS.provider, (value) => JSON.parse(value)),
      model: read("model", DEFAULT_SETTINGS.model, (value) => JSON.parse(value)),
      thresholds: read("thresholds", DEFAULT_SETTINGS.thresholds, (value) => JSON.parse(value)),
      playbook: read("playbook", DEFAULT_SETTINGS.playbook, (value) => JSON.parse(value)),
      toolAllowlist: read("toolAllowlist", DEFAULT_SETTINGS.toolAllowlist, (value) => JSON.parse(value)),
    };
  }

  pendingStreamCommand(): { value: string; requestedAt: number } | null {
    const value = this.setting("pendingStreamCommand");
    if (!value) return null;
    return { value: JSON.parse(value) as string, requestedAt: Number(this.setting("pendingRequestedAt") ?? 0) };
  }

  /** Hard, per-call tool gate read from the live allowlist (pack-layer enforcement). */
  toolAllowed(tool: string): boolean { return toolAllowed(this.getSettings().toolAllowlist, tool); }

  /** Validate and persist a settings patch. Stream-command changes always land as pending human approval. */
  applySettings(patch: unknown): { settings: WatcherSettings; pendingStreamCommand: { value: string; requestedAt: number } | null } {
    const { settings, streamCommandChanged } = validateSettingsPatch(patch, this.getSettings());
    // The stream command is never applied here: a changed command is stored pending until a human approves it.
    if (!streamCommandChanged) this.putSetting("streamCommand", JSON.stringify(settings.streamCommand));
    this.putSetting("questions", JSON.stringify(settings.questions));
    this.putSetting("provider", JSON.stringify(settings.provider));
    this.putSetting("model", JSON.stringify(settings.model));
    this.putSetting("thresholds", JSON.stringify(settings.thresholds));
    this.putSetting("playbook", JSON.stringify(settings.playbook));
    this.putSetting("toolAllowlist", JSON.stringify(settings.toolAllowlist));
    if (streamCommandChanged) {
      this.putSetting("pendingStreamCommand", JSON.stringify(settings.streamCommand));
      this.putSetting("pendingRequestedAt", String(Date.now()));
    }
    this.emit("state");
    return { settings, pendingStreamCommand: this.pendingStreamCommand() };
  }

  /** Human decision on the pending stream-command edit. Returns the resulting settings. */
  decidePendingStreamCommand(approved: unknown, note?: unknown): WatcherSettings {
    if (typeof approved !== "boolean" || (note !== undefined && typeof note !== "string"))
      throw invalid("approved must be a boolean and note must be a string");
    const pending = this.pendingStreamCommand();
    if (!pending) throw new ApiFault("conflict", "No pending stream-command edit");
    if (!approved) {
      this.putSetting("pendingStreamCommand", "");
      this.putSetting("pendingRequestedAt", "");
      this.emit("state");
      return this.getSettings();
    }
    this.putSetting("pendingStreamCommand", "");
    this.putSetting("pendingRequestedAt", "");
    this.putSetting("streamCommand", JSON.stringify(pending.value));
    this.emit("state");
    if (this.enabled && this.running) this.rearmStream();
    return this.getSettings();
  }

  private constructor(
    private readonly host: PackHost,
    dataDir: string,
    ask: Ask,
    private readonly resolveJevCredential: JevCredentialResolver,
  ) {
    super();
    mkdirSync(dataDir, { recursive: true, mode: 0o700 });
    this.db = new DatabaseSync(join(dataDir, "proactive-ops.sqlite"));
    this.db.exec(`
      PRAGMA journal_mode=WAL;
      CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS logs(
        id INTEGER PRIMARY KEY AUTOINCREMENT, insert_id TEXT NOT NULL UNIQUE, ts TEXT NOT NULL,
        severity TEXT NOT NULL, service TEXT NOT NULL, revision TEXT NOT NULL, method TEXT, route TEXT,
        status INTEGER, latency_ms INTEGER, message TEXT NOT NULL, error_type TEXT, entry TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS verdicts(
        log_id INTEGER PRIMARY KEY, status TEXT NOT NULL, fingerprint TEXT NOT NULL, decision TEXT,
        probability REAL, probabilities TEXT, impact REAL, model TEXT, error TEXT, judged_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS incidents(id TEXT PRIMARY KEY, fingerprint TEXT UNIQUE NOT NULL, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS managed_incident_agents(session_id TEXT NOT NULL, agent_id INTEGER NOT NULL, incident_id TEXT NOT NULL REFERENCES incidents(id), PRIMARY KEY(session_id,agent_id));
      CREATE INDEX IF NOT EXISTS logs_ts ON logs(ts);
    `);
    this.ask = ask;
  }

  static async open(host: PackHost, ask: Ask = askJev, templateDir = join(host.packDir, "assets/mock-repo-template")) {
    const migration = await migrateLegacyState(host);
    const service = new FleetWatcher(host, host.dataDir, ask, (provider) => host.credentials.read(provider, ctx));
    try {
      service.jevAvailable = await service.hasJevCredentials();
      service.opsHarness = await WatcherHarness.open(host, service, templateDir, migration.root);
      if (service.enabled && service.jevAvailable) service.start();
      return service;
    } catch (error) {
      service.db.close();
      throw error;
    }
  }
  contributions(session: PackSession) {
    if (!this.opsHarness) throw Error("Proactive harness is not open");
    return this.opsHarness.sessionContributions(session);
  }
  ready(session: PackSession) { return this.opsHarness!.ready(session); }

  get enabled() {
    const setting = this.db.prepare("SELECT value FROM settings WHERE key='enabled'").get() as { value: string } | undefined;
    return setting?.value === "1";
  }

  private async hasJevCredentials() {
    return Boolean(
      process.env.TYPESAFE_API_KEY ||
      process.env.OPENROUTER_API_KEY ||
      (await this.resolveJevCredential("typesafe")) ||
      (await this.resolveJevCredential("openrouter")),
    );
  }
  private setEnabled(enabled: boolean) {
    this.db.prepare("INSERT INTO settings(key,value) VALUES('enabled',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(enabled ? "1" : "0");
  }

  async activate(value: unknown) {
    if (typeof value !== "boolean") throw invalid("enabled must be a boolean");
    if (value) this.requireAdmission();
    if (value) {
      this.jevAvailable = await this.hasJevCredentials();
      if (!this.jevAvailable) {
        this.setEnabled(false);
        this.stop();
        this.emit("state");
        throw new ApiFault(
          "unavailable",
          "Jev needs a Typesafe or OpenRouter API key/provider credential (API key or OAuth).",
        );
      }
    }
    this.setEnabled(value);
    if (value) this.start();
    else {
      this.stop();
      await Promise.allSettled(this.inflight);
    }
    this.emit("state");
    return this.snapshot();
  }

  private start() {
    if (this.running) return;
    this.running = true;
    const judged = (this.db.prepare("SELECT COALESCE(MAX(log_id),0) AS id FROM verdicts").get() as { id: number }).id;
    this.cursor = Math.max(0, judged - 500);
    this.pollTimer = setInterval(() => this.poll(), 300);
    this.pollTimer.unref();
    if (this.getSettings().streamCommand) this.startStream();
    else {
      this.demoTimer = setInterval(() => this.emitDemoLog(), 2500);
      this.demoTimer.unref();
    }
    this.poll();
  }

  private stop() {
    clearInterval(this.pollTimer);
    clearInterval(this.demoTimer);
    clearTimeout(this.streamRestartTimer);
    this.pollTimer = undefined;
    this.demoTimer = undefined;
    this.streamRestartTimer = undefined;
    this.running = false;
    this.queue = [];
    this.stopStream();
  }

  private stopStream() {
    const child = this.streamChild;
    this.streamChild = undefined;
    if (child) { try { child.kill("SIGTERM"); } catch { /* already gone */ } }
  }

  /** Apply settings and re-arm the input source (external stream or demo generator). */
  rearmStream() {
    this.stopStream();
    clearTimeout(this.demoTimer);
    this.demoTimer = undefined;
    if (!this.running) return;
    if (this.getSettings().streamCommand) this.startStream();
    else {
      this.demoTimer = setInterval(() => this.emitDemoLog(), 2500);
      this.demoTimer.unref();
    }
  }

  private startStream() {
    const command = this.getSettings().streamCommand;
    if (!command || this.streamChild || this.streamRestartTimer) return;
    let child: ChildProcess;
    try {
      child = spawn("/bin/sh", ["-c", command], { stdio: ["ignore", "pipe", "pipe"] });
    } catch (error) {
      console.error("[watcher stream]", error);
      this.scheduleStreamRestart();
      return;
    }
    this.streamChild = child;
    this.streamLines = 0;
    // Per-stream epoch so identical lines never collide: occurrence identity, not content hash.
    this.streamEpoch = Date.now();
    child.stdout?.setEncoding("utf8");
    let buffer = "";
    child.stdout?.on("data", (chunk: string) => {
      buffer += chunk;
      for (let index = buffer.indexOf("\n"); index >= 0; index = buffer.indexOf("\n")) {
        const line = buffer.slice(0, index);
        buffer = buffer.slice(index + 1);
        this.ingestStreamLine(line);
      }
    });
    child.stderr?.resume();
    child.on("error", (error) => {
      if (this.streamChild === child) this.streamChild = undefined;
      console.error("[watcher stream]", error);
    });
    child.on("close", () => {
      if (this.streamChild === child) this.streamChild = undefined;
      this.scheduleStreamRestart();
    });
  }

  /** Restart an exited stream with bounded backoff while the watcher stays enabled. */
  private scheduleStreamRestart() {
    if (!this.running || !this.getSettings().streamCommand || this.streamRestartTimer) return;
    const delay = Math.min(30_000, 1000 * 2 ** this.streamRestartAttempts);
    this.streamRestartAttempts++;
    const timer = setTimeout(() => {
      if (this.streamRestartTimer === timer) this.streamRestartTimer = undefined;
      if (this.running && this.getSettings().streamCommand && !this.streamChild) this.startStream();
    }, delay);
    timer.unref();
    this.streamRestartTimer = timer;
  }

  private ingestStreamLine(line: string) {
    if (!line.trim()) return;
    this.streamLines++;
    this.streamRestartAttempts = 0;
    const parsed = parseStreamLine(line, new Date());
    const entry: LogEntry = {
      // Every occurrence of the same line is its own judged row; thresholds count occurrences.
      insertId: `stream-${this.streamEpoch}-${this.streamLines}-${parsed.insertId}`,
      timestamp: parsed.timestamp,
      severity: parsed.severity,
      resource: { type: "stream", labels: { service_name: parsed.service, revision_name: "stream" } },
      ...(parsed.method || parsed.status !== null
        ? { httpRequest: { ...(parsed.method ? { requestMethod: parsed.method } : {}), ...(parsed.route ? { requestUrl: parsed.route } : {}), ...(parsed.status !== null ? { status: parsed.status } : {}) } }
        : {}),
      jsonPayload: { message: parsed.message, ...(parsed.errorType ? { errorType: parsed.errorType } : {}) },
    };
    void this.ingest([entry]).catch((error) => console.error("[watcher stream]", error));
  }

  private emitDemoLog() {
    const sequence = ++this.demoSequence;
    const failed = sequence % 7 >= 4;
    const entry: LogEntry = {
      insertId: `fleet-demo-${sequence}`,
      timestamp: new Date().toISOString(),
      severity: failed ? "ERROR" : "INFO",
      resource: { type: "cloud_run_revision", labels: { service_name: "lumen-checkout", revision_name: "demo-r1" } },
      httpRequest: { requestMethod: "POST", requestUrl: "/checkout", status: failed ? 500 : 200 },
      jsonPayload: { message: failed ? "checkout database exception during payment" : "checkout completed", ...(failed ? { errorType: "DatabaseUnavailable" } : {}) },
    };
    void this.ingest([entry]).catch((error) => console.error("[proactive demo source]", error));
  }

  private poll() {
    if (!this.running) return;
    const rows = this.db.prepare(`
      SELECT l.* FROM logs l LEFT JOIN verdicts v ON v.log_id=l.id
      WHERE l.id>? AND v.log_id IS NULL ORDER BY l.id LIMIT 100
    `).all(this.cursor) as Record<string, unknown>[];
    for (const record of rows) {
      const row = this.toRow(record);
      this.cursor = row.id;
      this.emit("log", row);
      if (Date.now() - Date.parse(row.ts) > this.getSettings().thresholds.backlogMs) this.record(row, { status: "skipped", error: "Older than backlog window" });
      else this.queue.push(row);
    }
    this.pump();
  }

  private pump() {
    while (this.running && this.activeJudgments < this.getSettings().thresholds.jevConcurrency && this.queue.length) {
      const row = this.queue.shift()!;
      this.activeJudgments++;
      const task = this.judge(row).finally(() => {
        this.activeJudgments--;
        this.inflight.delete(task);
        this.pump();
      });
      this.inflight.add(task);
    }
  }

  private toRow(record: Record<string, unknown>): StreamRow {
    return {
      id: Number(record.id), ts: String(record.ts), severity: String(record.severity), service: String(record.service),
      revision: String(record.revision), method: record.method as string | null, route: record.route as string | null,
      status: record.status as number | null, latencyMs: record.latency_ms as number | null,
      message: String(record.message), errorType: record.error_type as string | null,
      entry: JSON.parse(String(record.entry)) as LogEntry,
    };
  }

  private fingerprint(row: StreamRow) {
    const kind = row.errorType ?? (row.status !== null && row.status >= 400
      ? `HTTP ${row.status}`
      : row.message.replace(/\b(sku|order|user|cart|key|client|category)=\S+/g, "$1=*").replace(/\d+/g, "#").slice(0, 64));
    return [row.service, row.method ? `${row.method} ${row.route}` : null, kind].filter(Boolean).join(" · ");
  }

  private record(row: StreamRow, fields: Partial<Verdict>) {
    const verdict: Verdict = { logId: row.id, status: "judged", fingerprint: this.fingerprint(row), judgedAt: Date.now(), ...fields };
    this.db.prepare(`
      INSERT OR REPLACE INTO verdicts(log_id,status,fingerprint,decision,probability,probabilities,impact,model,error,judged_at)
      VALUES(?,?,?,?,?,?,?,?,?,?)
    `).run(row.id, verdict.status, verdict.fingerprint, verdict.decision ?? null, verdict.probability ?? null,
      verdict.probabilities ? JSON.stringify(verdict.probabilities) : null, verdict.impact ?? null,
      verdict.model ?? null, verdict.error ?? null, verdict.judgedAt);
    this.emit("verdict", verdict);
    return verdict;
  }

  private async judge(row: StreamRow) {
    const settings = this.getSettings();
    try {
      const answers = await this.ask({
        service: row.service, severity: row.severity, revision: row.revision, method: row.method,
        route: row.route, status: row.status, message: row.message,
        jsonPayload: row.entry.jsonPayload ?? { message: row.message },
      }, settings.questions as unknown as Record<string, JevQuestion>, undefined, this.resolveJevCredential,
        { provider: settings.provider, model: settings.model });
      const answer = answers.verdict as { choice: string; confidence: number; probabilities: Record<string, number> };
      const impact = answers.impact as { noul: number };
      const verdict = this.record(row, {
        decision: answer.choice as Decision,
        probability: answer.probabilities[answer.choice] ?? answer.confidence,
        probabilities: answer.probabilities,
        impact: impact.noul,
      });
      await this.evaluate(verdict);
    } catch (error) {
      if (!this.closed) this.record(row, { status: "error", error: clipped(error instanceof Error ? error.message : String(error), 500) });
    }
  }

  private async evaluate(verdict: Verdict) {
    if (!this.running || !verdict.decision || verdict.decision === "normal" ||
      (verdict.decision === "incident" && (verdict.probability ?? 0) < 0.6) || this.triggering.has(verdict.fingerprint)) return;
    const thresholds = this.getSettings().thresholds;
    const threshold = verdict.decision === "incident" ? thresholds.incidentThreshold : thresholds.suspiciousThreshold;
    const since = new Date(Date.now() - thresholds.windowMs).toISOString();
    const hits = this.db.prepare(`
      SELECT l.id FROM logs l JOIN verdicts v ON v.log_id=l.id
      WHERE v.fingerprint=? AND v.decision=? AND l.ts>=? ORDER BY l.id DESC LIMIT 100
    `).all(verdict.fingerprint, verdict.decision, since) as { id: number }[];
    if (hits.length < threshold) return;
    this.triggering.add(verdict.fingerprint);
    try { await this.openIncident({ fingerprint: verdict.fingerprint, decision: verdict.decision, logIds: hits.map((hit) => hit.id) }); }
    finally { this.triggering.delete(verdict.fingerprint); }
  }

  get acceptingWork() { return this.admitting && !this.closedState; }

  requireAdmission() {
    if (!this.acceptingWork) throw new ApiFault("conflict", "Proactive Ops is draining; new work is disabled");
  }

  async openIncident(trigger: Trigger) {
    this.requireAdmission();
    if (this.db.prepare("SELECT 1 FROM incidents WHERE fingerprint=?").get(trigger.fingerprint)) return;
    const logIds = trigger.logIds.slice(-12);
    const rows = this.db.prepare(`SELECT * FROM logs WHERE id IN (${logIds.map(() => "?").join(",")}) ORDER BY id`).all(...logIds) as Record<string, unknown>[];
    const latest = this.toRow(rows.at(-1)!);
    const first = this.toRow(rows[0]);
    const seq = this.nextIncidentSequence();
    const id = `INC-${String(seq).padStart(4, "0")}`;
    const branch = `incident/${id.toLowerCase()}`;
    const worktree = join(this.opsHarness!.worktrees, id.toLowerCase());
    const title = `${latest.service}${latest.route ? ` ${latest.method} ${latest.route}` : ""}: ${latest.errorType ?? `HTTP ${latest.status ?? "anomaly"}`} ${trigger.decision} events`;
    const now = Date.now();
    const incident: OpsIncident = {
      id, title, fingerprint: trigger.fingerprint, service: latest.service, status: "starting",
      summary: `Jev labeled ${logIds.length} rows ${trigger.decision}. Waiting for a session to start the managed incident agent.`,
      conversationId: null, branch, worktree, revision: latest.revision, openedAt: now, updatedAt: now,
      timeline: [{ at: now, status: "starting", summary: `Opened by the watcher: ${trigger.fingerprint}` }],
      report: { rootCause: null, fix: null, tests: null, commit: null, diffStat: null, deployedRevision: null },
      trigger: trigger.decision,
      evidence: { logIds, firstSeen: first.ts, revision: latest.revision, commit: null },
      deploy: { status: "not_requested", updatedAt: now },
    };
    incident.summary += ` Evidence ${first.ts}–${latest.ts}; ${logIds.length} log rows.`;
    this.saveIncident(incident);
    // The durable ownerless incident agent is opened together with its record; restart re-kickoff is deduplicated by fingerprint.
    if (this.opsHarness) {
      try { await this.opsHarness.kickoffIncident(incident); }
      catch (error) { console.error("[watcher incident kickoff]", error); }
    }
  }

  private nextIncidentSequence() {
    const previous = Number((this.db.prepare("SELECT value FROM settings WHERE key='incident_seq'").get() as { value: string } | undefined)?.value ?? 0);
    const next = previous + 1;
    this.db.prepare("INSERT INTO settings(key,value) VALUES('incident_seq',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(String(next));
    return next;
  }

  async ingest(entries: unknown) {
    this.requireAdmission();
    if (!Array.isArray(entries) || entries.length < 1 || entries.length > 100) throw invalid("entries must contain 1 to 100 log entries");
    const insert = this.db.prepare(`
      INSERT OR IGNORE INTO logs(insert_id,ts,severity,service,revision,method,route,status,latency_ms,message,error_type,entry)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?)
    `);
    let accepted = 0;
    this.db.exec("BEGIN");
    try {
      for (const raw of entries) {
        if (!isObject(raw) || typeof raw.insertId !== "string" || !raw.insertId || raw.insertId.length > 200 ||
          typeof raw.timestamp !== "string" || !Number.isFinite(Date.parse(raw.timestamp)) ||
          typeof raw.severity !== "string" || !SEVERITIES.has(raw.severity) ||
          !isObject(raw.resource) || typeof raw.resource.type !== "string" || !isObject(raw.resource.labels) ||
          (raw.jsonPayload !== undefined && !isObject(raw.jsonPayload)) || (raw.labels !== undefined && !isObject(raw.labels)) ||
          (raw.httpRequest !== undefined && !isObject(raw.httpRequest)) || (JSON.stringify(raw) ?? "").length > 32_000)
          throw invalid("Each entry must be a bounded log entry with insertId, timestamp, severity, resource.labels, and object payloads");
        const entry = raw as unknown as LogEntry;
        const request = entry.httpRequest;
        if ((request?.requestMethod !== undefined && typeof request.requestMethod !== "string") ||
          (request?.requestUrl !== undefined && typeof request.requestUrl !== "string") ||
          (request?.status !== undefined && (!Number.isSafeInteger(request.status) || request.status < 100 || request.status > 599)) ||
          (entry.jsonPayload?.message !== undefined && typeof entry.jsonPayload.message !== "string"))
          throw invalid("Log message or HTTP request fields have an invalid shape");
        const labels = entry.resource.labels;
        const result = insert.run(entry.insertId, entry.timestamp, entry.severity,
          clipped(String(labels.service_name ?? labels.service ?? "unknown"), 200),
          clipped(String(labels.revision_name ?? labels.revision ?? "unknown"), 200),
          request?.requestMethod ? clipped(request.requestMethod, 20) : null,
          request?.requestUrl ? clipped(request.requestUrl, 500) : null,
          request?.status ?? null, null, clipped(String(entry.jsonPayload?.message ?? ""), 4000),
          typeof entry.jsonPayload?.errorType === "string" ? clipped(entry.jsonPayload.errorType, 200) : null,
          JSON.stringify(entry));
        accepted += Number(result.changes);
      }
      this.db.exec("COMMIT");
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
    this.db.exec(`
      DELETE FROM verdicts WHERE log_id <= (SELECT COALESCE(MAX(id),0)-5000 FROM logs);
      DELETE FROM logs WHERE id <= (SELECT COALESCE(MAX(id),0)-5000 FROM logs);
    `);
    this.poll();
    return { accepted };
  }

  incidentRecords() {
    return (this.db.prepare("SELECT value FROM incidents ORDER BY rowid DESC").all() as { value: string }[])
      .map((row) => JSON.parse(row.value) as OpsIncident);
  }

  incident(id: string) {
    const incident = this.incidentRecords().find((item) => item.id === id);
    if (!incident) throw notFound(`No incident ${id}`);
    return incident;
  }

  incidentByConversation(conversationId: number) {
    const incident = this.incidentRecords().find((item) => item.conversationId === conversationId);
    if (!incident) throw notFound("This durable conversation does not own an incident");
    return incident;
  }

  bindManagedIncidentAgent(sessionId: string, agentId: number, incidentId: string) {
    const existing = this.db.prepare("SELECT incident_id FROM managed_incident_agents WHERE session_id=? AND agent_id=?").get(sessionId, agentId) as { incident_id: string } | undefined;
    if (existing && existing.incident_id !== incidentId)
      throw new ApiFault("conflict", "Agent is already mapped to a different incident");
    this.db.prepare("INSERT OR IGNORE INTO managed_incident_agents(session_id,agent_id,incident_id) VALUES(?,?,?)")
      .run(sessionId, agentId, incidentId);
  }

  managedIncidentForAgent(sessionId: string, agentId: number) {
    const row = this.db.prepare("SELECT incident_id FROM managed_incident_agents WHERE session_id=? AND agent_id=?").get(sessionId, agentId) as { incident_id: string } | undefined;
    return row ? this.incident(row.incident_id) : undefined;
  }
  managedAgentForIncident(sessionId: string, incidentId: string) {
    const row = this.db.prepare("SELECT agent_id FROM managed_incident_agents WHERE session_id=? AND incident_id=?").get(sessionId, incidentId) as { agent_id: number } | undefined;
    return row?.agent_id;
  }

  saveIncident(incident: OpsIncident) {
    this.db.prepare("INSERT INTO incidents(id,fingerprint,value) VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET value=excluded.value")
      .run(incident.id, incident.fingerprint, JSON.stringify(incident));
    this.emit("incident", incident);
  }

  queryLogs(raw: Record<string, unknown>) {
    const limit = Number.isSafeInteger(raw.limit) ? Math.max(1, Math.min(100, Number(raw.limit))) : 30;
    const since = new Date(Date.now() - Math.max(1, Math.min(1440, Number(raw.since_minutes) || 30)) * 60_000).toISOString();
    const rows = this.db.prepare(`
      SELECT l.*,v.status AS v_status,v.decision AS v_decision,v.probability AS v_probability,v.fingerprint AS v_fingerprint,v.error AS v_error
      FROM logs l LEFT JOIN verdicts v ON v.log_id=l.id
      WHERE l.ts>=? AND (?='' OR l.service=?) AND (?='' OR l.route=?) AND (?=0 OR l.status=?)
        AND (?='' OR l.revision=?) AND (?='' OR l.message LIKE '%' || ? || '%') AND (?='' OR v.decision=?)
      ORDER BY l.id DESC LIMIT ?
    `).all(since, String(raw.service ?? ""), String(raw.service ?? ""), String(raw.route ?? ""), String(raw.route ?? ""),
      Number(raw.status ?? 0), Number(raw.status ?? 0), String(raw.revision ?? ""), String(raw.revision ?? ""),
      String(raw.text ?? ""), String(raw.text ?? ""), String(raw.jev ?? ""), String(raw.jev ?? ""), limit) as Record<string, unknown>[];
    return rows.map((record) => {
      const row = this.toRow(record);
      if (record.v_status) row.verdict = { logId: row.id, status: String(record.v_status), fingerprint: String(record.v_fingerprint), decision: record.v_decision as Decision | undefined, probability: record.v_probability as number | undefined, error: record.v_error as string | undefined, judgedAt: 0 };
      return raw.full === true ? row : { ...row, entry: undefined };
    });
  }

  logSummary(raw: Record<string, unknown>) {
    const sinceMinutes = Math.max(1, Math.min(1440, Number(raw.since_minutes) || 15));
    const since = new Date(Date.now() - sinceMinutes * 60_000).toISOString();
    const service = String(raw.service ?? "");
    const rows = this.db.prepare(`
      SELECT COUNT(*) AS rows, SUM(CASE WHEN l.status>=500 THEN 1 ELSE 0 END) AS errors,
        SUM(CASE WHEN v.decision='incident' THEN 1 ELSE 0 END) AS incidents,
        SUM(CASE WHEN v.decision='suspicious' THEN 1 ELSE 0 END) AS suspicious
      FROM logs l LEFT JOIN verdicts v ON v.log_id=l.id WHERE l.ts>=? AND (?='' OR l.service=?)
    `).get(since, service, service) as { rows: number; errors: number; incidents: number; suspicious: number };
    const revisions = this.db.prepare(`SELECT revision,COUNT(*) AS rows FROM logs WHERE ts>=? AND (?='' OR service=?) GROUP BY revision ORDER BY rows DESC`)
      .all(since, service, service);
    const fingerprints = this.db.prepare(`SELECT fingerprint,COUNT(*) AS rows FROM verdicts v JOIN logs l ON l.id=v.log_id WHERE l.ts>=? AND v.decision!='normal' GROUP BY fingerprint ORDER BY rows DESC LIMIT 20`)
      .all(since);
    return JSON.stringify({ sinceMinutes, service: service || null, ...rows, revisions, fingerprints }, null, 2);
  }

  snapshot() {
    const records = this.db.prepare(`
      SELECT l.*,v.status AS v_status,v.fingerprint AS v_fingerprint,v.decision AS v_decision,
        v.probability AS v_probability,v.probabilities AS v_probabilities,v.impact AS v_impact,
        v.model AS v_model,v.error AS v_error,v.judged_at AS v_judged_at
      FROM logs l LEFT JOIN verdicts v ON v.log_id=l.id ORDER BY l.id DESC LIMIT 200
    `).all() as Record<string, unknown>[];
    const missingAuth = !this.jevAvailable;
    return {
      enabled: this.enabled,
      status: this.enabled && missingAuth ? "error" : this.enabled ? "active" : missingAuth ? "missing_jev_credentials" : "inactive",
      settings: this.getSettings(),
      pendingStreamCommand: this.pendingStreamCommand(),
      ...(missingAuth ? { error: "Jev needs a Typesafe or OpenRouter API key/provider credential (API key or OAuth)." } : {}),
      logs: records.reverse().map((record) => {
        const row = this.toRow(record);
        if (record.v_status) row.verdict = {
          logId: row.id, status: String(record.v_status), fingerprint: String(record.v_fingerprint),
          decision: record.v_decision as Decision | undefined, probability: record.v_probability as number | undefined,
          probabilities: record.v_probabilities ? JSON.parse(String(record.v_probabilities)) : undefined,
          impact: record.v_impact as number | undefined, model: record.v_model as string | undefined,
          error: record.v_error as string | undefined, judgedAt: Number(record.v_judged_at),
        };
        return row;
      }),
      incidents: this.incidentRecords(),
    };
  }


  async requestDeploy(incidentId: string, summary: string) {
    this.requireAdmission();
    const incident = this.incident(incidentId);
    if (!incident.report.commit) throw new ApiFault("conflict", "Incident has no reviewed commit");
    if (!this.opsHarness) throw new ApiFault("unavailable", "Proactive agent harness is not available");
    return this.opsHarness.requestDeploy(incidentId, incident.report.commit, summary);
  }
  async decide(id: string, approved: unknown, note?: unknown) {
    if (typeof approved !== "boolean" || (note !== undefined && typeof note !== "string")) throw invalid("approved must be boolean and note must be a string");
    if (!this.opsHarness) throw new ApiFault("unavailable", "Proactive agent harness is not available");
    return this.opsHarness.decide(id, approved, typeof note === "string" ? clipped(note, 2000) : null);
  }
  async decideManaged(row: PackSession, incidentId: string, approved: unknown, note?: unknown) {
    if (typeof approved !== "boolean" || (note !== undefined && typeof note !== "string"))
      throw invalid("approved must be a boolean and note must be a string");
    const agentId = this.managedAgentForIncident(row.id, incidentId);
    if (agentId === undefined) throw new ApiFault("conflict", "No incident agent exists in this session");
    if (!this.managedIncidentForAgent(row.id, agentId)) throw new ApiFault("conflict", "Incident agent ownership is invalid");
    if (!this.opsHarness) throw new ApiFault("unavailable", "Proactive agent harness is not available");
    return this.opsHarness.decideManaged(row, incidentId, approved, typeof note === "string" ? clipped(note, 2000) : null);
  }
  async ensureAgent(row: PackSession, request: { kind: "ops-desk" } | { kind: "incident"; incidentId: string }) {
    this.requireAdmission();
    if (request.kind === "ops-desk") {
      const managed = await row.ensureAgent({
        key: "ops-desk", name: "Proactive Ops Desk",
        agent: { instructions: "You are the Fleet Ops desk for the Lumen Market mock service. Use the proactive tools to answer the on-call engineer. You do not edit code or deploy." },
        policy: { requiredExtensions: ["proactive-ops-desk"], derivedAgent: "detach" },
      }, ctx);
      return managed.summary;
    }
    if (!this.opsHarness) throw new ApiFault("unavailable", "Proactive agent harness is not available");
    const incident = this.incident(request.incidentId);
    this.opsHarness.prepareIncidentWorktree(incident);
    const key = `incident:${incident.id}`;
    const mapped = this.managedAgentForIncident(row.id, incident.id);
    if (mapped !== undefined) {
      const existing = await row.findAgent(key, ctx);
      if (!existing || existing.summary.id !== mapped) throw new ApiFault("conflict", "Canonical incident identity is missing; recovery must reconcile it before creating agents");
    }
    const managed = await row.ensureAgent({
      key, name: `Incident ${incident.id}`,
      agent: {
        extensions: [...(this.toolAllowed("bash") ? [CodingTools] : [])], cwd: incident.worktree,
        instructions: `Investigate ${incident.id}: ${incident.title}. Work only in isolated worktree ${incident.worktree} on branch ${incident.branch}. Never push, merge, rebase, switch branches, alter worktrees, or deploy externally. Deployment is simulated and approval-gated.`,
      },
      policy: { lockCwd: true, requiredExtensions: ["proactive-incident-agent"], derivedAgent: "detach" },
    }, ctx);
    const { conversation: agent, summary } = managed;
    this.bindManagedIncidentAgent(row.id, summary.id, incident.id);
    await agent.submit({
      type: "input", content: incidentPlaybook(incident, this.getSettings().playbook),
      requestId: `managed-incident-${row.id}-${incident.id}-brief`, whenBusy: "followUp",
    }, ctx);
    if (incident.report.commit) {
      const cardKey = `${incident.id}:${incident.report.commit}`;
      await agent.commit(async (tx) => {
        const cards = await tx.doc(IncidentReviewCards);
        if (cards.items[cardKey]) return;
        cards.items[cardKey] = true;
        await tx.appendEntry(agent.id, {
          kind: "fleet.proactive.incident-review",
          data: {
            incidentId: incident.id, title: incident.title, service: incident.service, branch: incident.branch,
            commit: incident.report.commit, summary: incident.summary, rootCause: incident.report.rootCause,
            fix: incident.report.fix, tests: incident.report.tests, diffStat: incident.report.diffStat,
            text: `Review ${incident.id} · ${incident.title}`,
          },
        });
      }, ctx);
    }
    return summary;
  }


  review(id: string) {
    if (!this.opsHarness) throw new ApiFault("unavailable", "Proactive agent harness is not available");
    return this.opsHarness.review(id);
  }

  async quiesce() {
    this.admitting = false;
    this.stop();
    await Promise.allSettled(this.inflight);
  }

  private get closed() { return this.closedState; }
  async close() {
    if (this.closedState) return;
    await this.quiesce();
    this.closedState = true;
    this.db.close();
  }
}
