// Pure parsing helpers for tool-output status affordances (#72).
// Shared shape with the TUI implementation (apps/fleet-tui/src/notices.ts).

export type HarnessLevel = "error" | "warning" | "info";

export interface HarnessMessage {
  level: HarnessLevel;
  /** Inner message with the leading `[level]` marker stripped. */
  message: string;
  /** Tool output outside the harness block; keeps rendering raw. */
  remainder: string;
}

/** A `<harness>` block anywhere in tool output. Unclosed/malformed blocks do not match. */
const HARNESS_BLOCK = /<harness>\s*\n?([\s\S]*?)\s*<\/harness>/;

const MARKER = /^\s*\[([A-Za-z]+)\]\s*/;

/** Known level markers map to their level; anything else (or none) falls back to info. */
export function levelForMarker(marker: string | undefined): HarnessLevel {
  const m = (marker ?? "").toLowerCase();
  if (m === "error") return "error";
  if (m === "warning" || m === "warn") return "warning";
  return "info";
}

export function parseHarnessMessage(text: string): HarnessMessage | null {
  if (typeof text !== "string") return null;
  const match = HARNESS_BLOCK.exec(text);
  if (!match) return null;
  const inner = match[1];
  const markerMatch = MARKER.exec(inner);
  const message = inner.replace(MARKER, "").replace(/^\s+|\s+$/g, "");
  if (!markerMatch && !message) return null;
  const remainder =
    text.slice(0, match.index) + text.slice(match.index + match[0].length);
  return {
    level: levelForMarker(markerMatch?.[1]),
    message,
    remainder,
  };
}

/* ------------------------------- Fleet system notices ------------------------------- */

export interface FleetNotice {
  /** Notice kind, e.g. "job". */
  kind: string;
  /** Job run status from the payload ("", "completed", "failed", …). */
  status: string;
  /** Stable JSON payload fields, in declaration order. */
  fields: [string, string][];
  /** Harness instruction boilerplate that follows the payload. */
  boilerplate: string;
  /** Full raw notice text (for the collapsed details). */
  raw: string;
}



/** Notice status vocabulary mirrors the SDK JobRunStatus. */
export type NoticeLevel = "ok" | "err" | "warn" | "info";

/** completed → ok; failed/aborted/declined → err; running/waiting → warn; unknown → info. */
export function noticeLevel(status: string): NoticeLevel {
  switch ((status ?? "").toLowerCase()) {
    case "completed":
      return "ok";
    case "failed":
    case "aborted":
    case "declined":
      return "err";
    case "running":
    case "waiting":
      return "warn";
    default:
      return "info";
  }
}

const NOTICE_HEAD =
  /^Fleet [^\n:]*\b(?:completion follow-up|background job result|durable job result|notice)\b[^\n:]*:\s*$/i;

/**
 * Detects a Fleet system notice delivered as message text:
 *   Fleet completion follow-up (...):
 *   {"kind":"job","taskId":2791,...}
 *   Read the complete result with ... (boilerplate)
 * Returns null when the head line or JSON payload is absent.
 */
export function parseFleetNotice(text: string): FleetNotice | null {
  if (typeof text !== "string") return null;
  const lines = text.replace(/\s+$/, "").split("\n");
  if (!lines.length || !NOTICE_HEAD.test(lines[0].trim())) return null;
  const jsonIndex = lines.findIndex((l, i) => i > 0 && l.trim().startsWith("{"));
  if (jsonIndex < 0) return null;
  let payload: Record<string, unknown>;
  try {
    payload = JSON.parse(lines[jsonIndex].trim());
  } catch {
    return null;
  }
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return null;
  const boilerplate = lines
    .slice(jsonIndex + 1)
    .join("\n")
    .trim();
  return {
    kind: typeof payload.kind === "string" ? payload.kind : "system",
    status: typeof payload.status === "string" ? payload.status : "",
    fields: Object.entries(payload).map(([key, value]) => [
      key,
      typeof value === "string" ? value : JSON.stringify(value),
    ]),
    boilerplate,
    raw: text,
  };
}
