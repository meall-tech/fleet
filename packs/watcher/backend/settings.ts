import { createHash } from "node:crypto";

/** Agent- and human-editable watcher configuration, validated before it ever touches state. */

export type JevQuestionConfig = {
  verdict: { type: "choice"; instructions: string; criteria: { normal: string; suspicious: string; incident: string } };
  impact: { type: "noul"; instructions: string };
};
export type ThresholdConfig = {
  incidentThreshold: number;
  suspiciousThreshold: number;
  windowMs: number;
  backlogMs: number;
  jevConcurrency: number;
};
export type WatcherSettings = {
  streamCommand: string | null;
  questions: JevQuestionConfig;
  provider: "auto" | "typesafe" | "openrouter";
  model: string | null;
  thresholds: ThresholdConfig;
  playbook: string;
  toolAllowlist: string[];
};

/**
 * Tool ids the incident-agent allowlist may grant. "bash" gates shell access (CodingTools).
 * read/write/edit are the file tools implicitly attached by CodingTools; they are gated explicitly
 * so an incident agent can still read and edit the code it must fix while shell access stays separate.
 */
export const ALLOWABLE_TOOLS = ["query_logs", "log_summary", "list_incidents", "update_incident", "submit_fix", "deploy", "configure_watcher", "bash", "read", "write", "edit"] as const;
export type AllowableTool = (typeof ALLOWABLE_TOOLS)[number];

export const DEFAULT_SETTINGS: WatcherSettings = {
  streamCommand: null,
  questions: {
    verdict: {
      type: "choice",
      instructions: "Classify this production log line for an on-call engineer.",
      criteria: {
        normal: "Routine expected output or expected client failures.",
        suspicious: "Unusual warning, slow query, or recoverable upstream issue.",
        incident: "Our code is failing real customers: exceptions, data loss, or core-flow 5xx.",
      },
    },
    impact: { type: "noul", instructions: "Score customer impact from 0 (none) to 1 (severe)." },
  },
  provider: "auto",
  model: null,
  thresholds: { incidentThreshold: 3, suspiciousThreshold: 8, windowMs: 120_000, backlogMs: 15 * 60_000, jevConcurrency: 6 },
  playbook: `Investigate this production incident. Work only in your isolated worktree and branch; main is the production baseline. Never push, merge, rebase, switch branch, or alter worktrees.\n\n1. Report investigating; summarize the evidence rows and query the matching log rows.\n2. Establish root cause from the logs and the code at the reported revision.\n3. Report root_cause_found, then fix_in_progress. Make the smallest fix and add a regression test.\n4. Call submit_fix: the test must fail on the baseline and the suite must pass on your branch.\n5. Summarize impact/root cause/fix/proof and call deploy; it waits for human approval and performs only a simulated rollout.\n\nBe concise. Never deploy externally.`,
  toolAllowlist: [...ALLOWABLE_TOOLS],
};

const DECISIONS = ["normal", "suspicious", "incident"] as const;

const fail = (message: string): never => { throw Error(`Invalid watcher settings: ${message}`); };

function boundedText(value: unknown, max: number): string {
  if (typeof value !== "string") return fail("expected text");
  if (value.length > max) return fail(`expected at most ${max} characters`);
  return value;
}

export function normalizeStreamCommand(raw: unknown): string | null {
  if (raw === null || raw === undefined || raw === "") return null;
  const command = boundedText(raw, 2000);
  if (!command.trim()) return null;
  if (/[\0]/.test(command)) fail("stream command contains a NUL byte");
  if (command.length > 2000) fail("stream command exceeds 2000 characters");
  if (!command.trim()) fail("stream command is empty");
  return command.trim();
}

export function validateQuestions(raw: unknown): JevQuestionConfig {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) fail("questions must be an object");
  const questions = raw as Record<string, unknown>;
  const verdict = questions.verdict;
  if (typeof verdict !== "object" || verdict === null) fail("questions.verdict must be an object");
  const v = verdict as Record<string, unknown>;
  if (v.type !== "choice") fail('questions.verdict.type must be "choice"');
  if (typeof v.instructions !== "string" || v.instructions.length > 2000) fail("questions.verdict.instructions must be text of at most 2000 characters");
  if (typeof v.criteria !== "object" || v.criteria === null || Array.isArray(v.criteria)) fail("questions.verdict.criteria must be an object");
  const criteria = v.criteria as Record<string, unknown>;
  for (const decision of DECISIONS)
    if (typeof criteria[decision] !== "string" || (criteria[decision] as string).length > 2000)
      fail(`questions.verdict.criteria.${decision} must be text of at most 2000 characters`);
  if (Object.keys(criteria).some((key) => !DECISIONS.includes(key as never))) fail("questions.verdict.criteria must only contain normal, suspicious, incident");
  const impact = questions.impact;
  if (typeof impact !== "object" || impact === null) fail("questions.impact must be an object");
  const i = impact as Record<string, unknown>;
  if (i.type !== "noul") return fail('questions.impact.type must be "noul"');
  if (typeof i.instructions !== "string" || i.instructions.length > 2000) return fail("questions.impact.instructions must be text of at most 2000 characters");
  return {
    verdict: {
      type: "choice",
      instructions: v.instructions as string,
      criteria: { normal: criteria.normal as string, suspicious: criteria.suspicious as string, incident: criteria.incident as string },
    },
    impact: { type: "noul", instructions: i.instructions as string },
  };
}

export function validateProvider(raw: unknown): WatcherSettings["provider"] {
  if (raw === "auto" || raw === "typesafe" || raw === "openrouter") return raw;
  return fail('provider must be "auto", "typesafe", or "openrouter"');
}

export function validateModel(raw: unknown): string | null {
  if (raw === null || raw === undefined || raw === "") return null;
  const model = boundedText(raw, 200);
  if (!/^[A-Za-z0-9~._\/:-]{1,200}$/.test(model)) fail("model must match [A-Za-z0-9~._/:-] and be at most 200 characters");
  return model;
}

export function validateThresholds(raw: unknown): ThresholdConfig {
  const value = (raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {}) as Record<string, unknown>;
  const int = (key: string, min: number, max: number, fallback: number): number => {
    const n = value[key] === undefined ? fallback : (value[key] as unknown) as number;
    if (typeof n !== "number" || !Number.isSafeInteger(n) || n < min || n > max) fail(`${key} must be an integer between ${min} and ${max}`);
    return n;
  };
  return {
    incidentThreshold: int("incidentThreshold", 1, 100, DEFAULT_SETTINGS.thresholds.incidentThreshold),
    suspiciousThreshold: int("suspiciousThreshold", 1, 100, DEFAULT_SETTINGS.thresholds.suspiciousThreshold),
    windowMs: int("windowMs", 5_000, 3_600_000, DEFAULT_SETTINGS.thresholds.windowMs),
    backlogMs: int("backlogMs", 0, 3_600_000, DEFAULT_SETTINGS.thresholds.backlogMs),
    jevConcurrency: int("jevConcurrency", 1, 12, DEFAULT_SETTINGS.thresholds.jevConcurrency),
  };
}

export function validatePlaybook(raw: unknown): string {
  const playbook = boundedText(raw === undefined || raw === null ? DEFAULT_SETTINGS.playbook : raw, 20_000);
  if (!playbook.trim()) fail("playbook must not be empty");
  if (playbook.length > 20_000) fail("playbook exceeds 20000 characters");
  return playbook;
}

export function validateToolAllowlist(raw: unknown): string[] {
  if (raw === undefined || raw === null) return [...DEFAULT_SETTINGS.toolAllowlist];
  if (!Array.isArray(raw)) fail("toolAllowlist must be an array of tool ids");
  const seen = new Set<string>();
  for (const entry of raw as unknown[]) {
    if (typeof entry !== "string" || !(ALLOWABLE_TOOLS as readonly string[]).includes(entry)) fail(`toolAllowlist entries must be among ${ALLOWABLE_TOOLS.join(", ")}`);
    seen.add(entry as string);
  }
  return [...seen];
}

/** Validate a full settings patch; unknown top-level keys are rejected so edits cannot drift. */
export function validateSettingsPatch(patch: unknown, current: WatcherSettings): { settings: WatcherSettings; streamCommandChanged: boolean } {
  if (typeof patch !== "object" || patch === null || Array.isArray(patch)) fail("settings must be an object");
  const keys = Object.keys(patch as Record<string, unknown>);
  const allowed = ["streamCommand", "questions", "provider", "model", "thresholds", "playbook", "toolAllowlist"];
  for (const key of keys) if (!allowed.includes(key)) fail(`unknown settings key: ${key}`);
  const settings: WatcherSettings = { ...current };
  if ("streamCommand" in (patch as Record<string, unknown>))
    settings.streamCommand = normalizeStreamCommand((patch as Record<string, unknown>).streamCommand);
  if ("questions" in (patch as Record<string, unknown>)) settings.questions = validateQuestions((patch as Record<string, unknown>).questions);
  if ("provider" in (patch as Record<string, unknown>)) settings.provider = validateProvider((patch as Record<string, unknown>).provider);
  if ("model" in (patch as Record<string, unknown>)) settings.model = validateModel((patch as Record<string, unknown>).model);
  if ("thresholds" in (patch as Record<string, unknown>)) settings.thresholds = validateThresholds((patch as Record<string, unknown>).thresholds);
  if ("playbook" in (patch as Record<string, unknown>)) settings.playbook = validatePlaybook((patch as Record<string, unknown>).playbook);
  if ("toolAllowlist" in (patch as Record<string, unknown>)) settings.toolAllowlist = validateToolAllowlist((patch as Record<string, unknown>).toolAllowlist);
  const streamCommandChanged = settings.streamCommand !== current.streamCommand;
  return { settings, streamCommandChanged };
}

/** Cheap content identity for stream lines; the watcher uses it as a stable insert id. */
export function lineFingerprint(line: string): string {
  return createHash("sha1").update(line).digest("hex").slice(0, 24);
}

const clipped = (value: string, max: number) => value.length > max ? value.slice(0, max) : value;
const isObject = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);

/** What the watcher's tools may do: hard gate applied at the pack layer, per call. */
export function toolAllowed(allowlist: string[], tool: string): boolean {
  return allowlist.includes(tool);
}

export type ParsedLine = {
  insertId: string;
  timestamp: string;
  severity: string;
  service: string;
  method: string | null;
  route: string | null;
  status: number | null;
  message: string;
  errorType: string | null;
  raw: string;
};

/** Line-level parsing for a configured external stream: JSON lines when possible, plain text otherwise. */
export function parseStreamLine(line: string, now = new Date()): ParsedLine {
  const raw = clipped(line, 8000);
  let payload: unknown = null;
  try { payload = JSON.parse(raw); } catch { payload = null; }
  if (isObject(payload)) {
    const entry = payload as Record<string, unknown>;
    const severity = typeof entry.severity === "string" ? entry.severity.toUpperCase()
      : typeof entry.level === "string" ? entry.level.toUpperCase() : "INFO";
    const http = isObject(entry.httpRequest) ? entry.httpRequest as Record<string, unknown> : {};
    const status = typeof http.status === "number" && Number.isSafeInteger(http.status) && http.status >= 100 && http.status <= 599 ? http.status : null;
    const method = typeof http.requestMethod === "string" ? http.requestMethod : typeof entry.method === "string" ? entry.method : null;
    const route = typeof http.requestUrl === "string" ? http.requestUrl : typeof entry.route === "string" ? entry.route : null;
    const message = typeof entry.message === "string" ? entry.message : clipped(raw, 4000);
    const labels = isObject(entry.labels) ? entry.labels as Record<string, unknown> : {};
    const service = clipped(String(entry.service ?? labels.service ?? "stream"), 200);
    return {
      insertId: `stream-${lineFingerprint(raw)}`,
      timestamp: typeof entry.timestamp === "string" && Number.isFinite(Date.parse(entry.timestamp)) ? entry.timestamp : now.toISOString(),
      severity: ["DEBUG", "INFO", "NOTICE", "WARNING", "ERROR", "CRITICAL"].includes(severity) ? severity : "INFO",
      service, method: method ? clipped(method, 20) : null, route: route ? clipped(route, 500) : null,
      status, message: clipped(message, 4000),
      errorType: typeof entry.errorType === "string" ? clipped(entry.errorType, 200) : null,
      raw,
    };
  }
  const severity = /error|exception|fatal|panic/i.test(raw) ? "ERROR" : /warn/i.test(raw) ? "WARNING" : "INFO";
  return { insertId: `stream-${lineFingerprint(raw)}`, timestamp: now.toISOString(), severity, service: "stream", method: null, route: null, status: null, message: clipped(raw, 4000), errorType: null, raw };
}
