import type { ToolCallView } from "@sdk/transcript";

const clip = (text: string, max = 600) => text.length > max ? text.slice(0, max) + "…" : text;
const record = (value: unknown): Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};

/** A bounded, plain-text glance at intent, never a copy of a large payload. */
export function toolInputPreview(name: string, input: unknown): string {
  const args = record(input);
  if (name === "bash" && typeof args.command === "string") return clip(args.command.trim(), 1200);
  const path = [args.path, args.file_path, args.filePath].find(v => typeof v === "string") as string | undefined;
  if (path && ["read", "read_file", "write", "write_file", "edit", "edit_file"].includes(name)) {
    const extra = name.startsWith("read") ? [typeof args.offset === "number" ? `from line ${args.offset}` : "", typeof args.limit === "number" ? `${args.limit} lines` : ""].filter(Boolean).join(" · ")
      : name.startsWith("write") && typeof args.content === "string" ? `${args.content.length.toLocaleString()} characters`
      : Array.isArray(args.edits) ? `${args.edits.length} edit${args.edits.length === 1 ? "" : "s"}` : "";
    return clip(path + (extra ? ` · ${extra}` : ""));
  }
  const main = ["query", "pattern", "url", "command", "job", "path", "file_path", "task_id", "sessionId", "agent_id"];
  const keys = [...main.filter(key => key in args), ...Object.keys(args).filter(key => !main.includes(key))];
  const parts: string[] = [];
  for (const key of keys) {
    const value = args[key];
    if (["content", "oldText", "newText", "old_string", "new_string"].includes(key)) continue;
    const text = typeof value === "string" ? clip(value.trim(), 180) : typeof value === "number" || typeof value === "boolean" ? String(value) : Array.isArray(value) ? `${value.length} items` : "";
    if (text) parts.push(`${key.replaceAll("_", " ")}: ${text}`);
    if (parts.length === 3) break;
  }
  return parts.length ? clip(parts.join(" · ")) : typeof input === "string" ? clip(input) : "";
}

/** Prefer the explicit diagnostic, otherwise the first useful error line(s). */
export function toolErrorPreview(call: Pick<ToolCallView, "status" | "summary" | "result" | "output">): string {
  if (call.status !== "error") return "";
  const source = call.summary?.error || call.result || call.output || "";
  // eslint-disable-next-line no-control-regex -- Strip terminal ANSI escapes from diagnostics.
  const text = source.slice(0, 12000).replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, "");
  const lines = text.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  const meaningful = lines.find(line => /\b(error|failed|exception|denied|not found|fatal|exit code)\b/i.test(line));
  return clip(meaningful || lines.slice(0, 2).join(" · "), 240);
}
