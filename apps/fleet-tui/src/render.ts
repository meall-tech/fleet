// Transcript items (from the SDK, same as the web client) → pi-tui components, cached by item id.
// Only items whose content changed are rebuilt; the live assistant reuses its Markdown blocks.
import {
  Container,
  Markdown,
  truncateToWidth,
  wrapTextWithAnsi,
  type Component,
} from "@earendil-works/pi-tui";
import type { ToolCallView, TranscriptItem } from "../../fleet-sdk/src/transcript.ts";
import type { WireImage } from "../../fleet-sdk/src/api.ts";
import { ArtifactCache, artifactReferences, terminalText } from "./artifacts.ts";
import { c, markdownTheme } from "./theme.ts";
import { parseHarnessMessage, parseFleetNotice, noticeLevel, type HarnessLevel, type FleetNotice } from "./notices.ts";

const SPIN = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];
/** Advanced by the app while a tool runs; running tool rows read it at render time. */
export const spinner = { frame: 0 };
const TAIL = 6;

/** One styled line, cut to the width. */
export class Line implements Component {
  constructor(public text: string) {}
  render(width: number) {
    return [truncateToWidth(this.text, width)];
  }
  invalidate() {}
}

/** Wrapped text with a first-line prefix and a hanging indent. */
class Wrapped implements Component {
  constructor(
    private text: string,
    private prefix: string,
    private style: (s: string) => string,
    private indent = "  ",
  ) {}
  render(width: number) {
    const inner = Math.max(1, width - 2);
    const lines = this.text.split("\n").flatMap((l) => (l ? wrapTextWithAnsi(l, inner) : [""]));
    return lines.map((l, i) => truncateToWidth((i ? this.indent : this.prefix) + this.style(l), width));
  }
  invalidate() {}
}

function argsPreview(call: ToolCallView) {
  const args = call.args as Record<string, unknown> | undefined;
  if (args && typeof args === "object") {
    for (const key of ["command", "path", "file_path", "pattern", "task", "query"])
      if (typeof args[key] === "string") return (args[key] as string).replace(/\s+/g, " ");
  }
  const json = JSON.stringify(call.args ?? {});
  return json === "{}" ? "" : json;
}

export class ToolRow implements Component {
  constructor(
    private call: ToolCallView,
    private expand: boolean,
  ) {}
  render(width: number) {
    const s = this.call.status;
    const icon =
      s === "running" ? c.warn(SPIN[spinner.frame % SPIN.length]) :
      s === "sleeping" ? c.secondary("◌") :
      s === "waiting" ? c.warn("◷") :
      s === "done" ? c.ok("✓") :
      s === "error" ? c.err("✗") : c.muted("○");
    const parent = this.call.parentCallId ? c.muted(` ↳ parent ${this.call.parentCallId}`) : "";
    const head = truncateToWidth(`${icon} ${c.bold(this.call.name)} ${c.muted(argsPreview(this.call))}${parent}`, width);
    const body = (this.call.result ?? this.call.output ?? "").replace(/\s+$/, "");
    const harness = parseHarnessMessage(body);
    const bodyLines = body ? body.split("\n") : [];
    // A harness block becomes a distinct styled segment: level icon + message,
    // with the surrounding output rendered raw (marker stripped).
    const harnessSegment = (level: HarnessLevel, message: string) =>
      level === "error" ? c.err(`✗ ${message}`) :
      level === "warning" ? c.warn(`⚠ ${message}`) :
      c.secondary(`ℹ ${message}`);
    const all: { text: string; styled?: boolean }[] = harness
      ? [
          ...(harness.remainder.trim() ? harness.remainder.replace(/^\s*\n/, "").split("\n").map((text) => ({ text })) : []),
          { text: harnessSegment(harness.level, harness.message), styled: true },
        ]
      : bodyLines.map((text) => ({ text }));
    if (this.call.details !== undefined) all.push({ text: `Details: ${terminalText(JSON.stringify(this.call.details))}` });
    if (this.call.diagnostics?.length) all.push({ text: `Diagnostics: ${terminalText(JSON.stringify(this.call.diagnostics))}` });
    if (this.call.droppedBytes || this.call.droppedLines)
      all.push({ text: `Output omitted: ${this.call.droppedBytes ?? 0} bytes, ${this.call.droppedLines ?? 0} lines` });
    if (this.call.summary?.error) all.push({ text: `Error: ${terminalText(this.call.summary.error)}` });
    if (!all.length) return [head];
    const shown = this.expand ? all : all.slice(-TAIL);
    const gutter = c.muted("  │ ");
    const rendered: { text: string; styled?: boolean }[] = [];
    const lines: string[] = [];
    for (const row of shown) {
      if (this.expand) {
        for (const wrapped of row.text ? wrapTextWithAnsi(row.text, Math.max(1, width - 4)) : [""]) {
          rendered.push(row);
          lines.push(wrapped);
        }
      } else {
        rendered.push(row);
        lines.push(row.text);
      }
    }
    const out = [
      head,
      ...lines.map((l, i) =>
        truncateToWidth(gutter + (rendered[i].styled ? l : s === "error" ? c.err(l) : l), width),
      ),
    ];
    if (all.length > shown.length)
      out.splice(1, 0, truncateToWidth(c.muted(`  │ … ${all.length - shown.length} earlier lines (ctrl+o)`), width));
    return out;
  }
  invalidate() {}
}

/** Fleet system notice card: a compact boxed key/value card, not agent chat. */
export class FleetNoticeRow implements Component {
  constructor(
    private notice: FleetNotice,
    private expand: boolean,
  ) {}
  render(width: number) {
    // Card color reflects the job run status: completed green (ok),
    // failed/aborted/declined red, running/waiting amber, else info.
    const headColor = { ok: c.ok, err: c.err, warn: c.warn, info: c.secondary }[noticeLevel(this.notice.status)] as (s: string) => string;
    const head = truncateToWidth(
      `${headColor("▣")} ${c.bold("Notice")} ${c.secondary(`· ${this.notice.kind}`)}`,
      width,
    );
    const rows = this.expand
      ? [...this.notice.fields, ["boilerplate", this.notice.boilerplate] as [string, string]]
      : this.notice.fields;
    return [
      head,
      ...rows.flatMap(([key, value]) =>
        wrapTextWithAnsi(`${key}: ${terminalText(value)}`, Math.max(1, width - 4)).map((l, i) =>
          truncateToWidth(`  ${i === 0 ? c.muted(key) : ""}${i === 0 ? l.slice(key.length) : l}`, width),
        ),
      ),
    ];
  }
  invalidate() {}
}

class Stack implements Component {
  constructor(public parts: Component[] = []) {}
  render(width: number) {
    return this.parts.flatMap((p) => p.render(width));
  }
  invalidate() {
    for (const p of this.parts) p.invalidate();
  }
}

/** Slots read the App cache at render time, preserving the cache's stable Image instance. */
class ArtifactSlot implements Component {
  constructor(private cache: ArtifactCache | undefined, private id: string, private hash?: string, private name?: string) {}
  render(width: number) {
    const preview = this.cache?.lookup(this.id, this.hash);
    const meta = preview?.metadata;
    const label = terminalText(meta ? `${meta.name} · ${meta.mimeType} · ${meta.size} bytes` : this.name ?? `Artifact ${this.id}`);
    return [
      ...new Wrapped(label, c.accent("▧ "), c.secondary).render(width),
      ...new Wrapped(`/artifact save ${this.id} · /artifact open ${this.id}`, "  ", c.muted).render(width),
      ...(preview?.image?.render(width) ?? new Wrapped(terminalText(preview?.state ?? "Loading preview…"), "  ", c.muted).render(width)),
    ];
  }
  invalidate() { this.cache?.lookup(this.id, this.hash)?.image?.invalidate(); }
}
class WireImageSlot implements Component {
  constructor(private cache: ArtifactCache | undefined, private image: WireImage) {}
  render(width: number) {
    const preview = this.cache?.wire(this.image);
    return preview?.image?.render(width) ?? new Wrapped(terminalText(`[${this.image.mimeType}] ${preview?.state ?? "Loading image…"} · preserved message image`), "  ", c.muted).render(width);
  }
  invalidate() { this.cache?.wire(this.image)?.image?.invalidate(); }
}
function referenceComponents(text: string, cache?: ArtifactCache): Component[] {
  return artifactReferences(text).map((id) => new ArtifactSlot(cache, id));
}
function toolComponent(call: ToolCallView, expand: boolean, cache?: ArtifactCache): Component {
  return new Stack([new ToolRow(call, expand), ...(call.images ?? []).map((image) => new WireImageSlot(cache, image)), ...referenceComponents(call.result ?? call.output ?? "", cache)]);
}

/** Assistant message: Markdown text blocks (reused across deltas), thinking, tool rows, errors. */
class AssistantView extends Stack {
  private markdown = new Map<number, Markdown>();
  constructor(private media?: ArtifactCache) { super(); }
  update(item: Extract<TranscriptItem, { kind: "assistant" }>, expand: boolean) {
    const parts: Component[] = [new Line("")];
    item.blocks.forEach((block, i) => {
      if (block.type === "text") {
        // Fleet system notices (completion follow-ups / job results) arrive as
        // plain text blocks; render them as a card instead of agent Markdown.
        const notice = parseFleetNotice(block.text);
        if (notice) {
          parts.push(new FleetNoticeRow(notice, expand));
          return;
        }
        let md = this.markdown.get(i);
        if (!md) {
          md = new Markdown(block.text, 0, 0, markdownTheme);
          this.markdown.set(i, md);
        } else md.setText(block.text);
        parts.push(md);
        parts.push(...referenceComponents(block.text, this.media));
      } else if (block.type === "thinking") {
        parts.push(
          expand
            ? new Wrapped(block.text, c.muted("∴ "), (s) => c.italic(c.muted(s)))
            : new Line(c.italic(c.muted(`∴ ${block.text.replace(/\s+/g, " ")}`))),
        );
      } else if (block.type === "tool") {
        parts.push(toolComponent(block.call, expand, this.media));
      }
    });
    if (item.streaming && !item.blocks.length) parts.push(new Line(c.muted("…")));
    if (item.error) parts.push(new Line(c.err(`! ${item.error}`)));
    this.parts = parts;
  }
}

export function itemComponent(item: TranscriptItem, expand: boolean, media?: ArtifactCache): Component {
  switch (item.kind) {
    case "user": {
      // Fleet system notices can arrive queued as user-kind turns ("YOU"),
      // never written by the human operator; render them as a card.
      const userNotice = parseFleetNotice(item.text);
      if (userNotice) return new Stack([new Line(""), new FleetNoticeRow(userNotice, expand)]);
      return new Stack([new Line(""), new Wrapped(item.text, c.user("› "), c.user), ...(item.images ?? []).map((image) => new WireImageSlot(media, image)), ...referenceComponents(item.text, media)]);
    }
    case "assistant": {
      const view = new AssistantView(media);
      view.update(item, expand);
      return view;
    }
    case "tool-result":
      return toolComponent(
        { callId: String(item.id), name: item.name, args: undefined, status: item.isError ? "error" : "done", result: item.text, images: item.images },
        expand, media,
      );
    case "tool":
      return toolComponent(item.call, expand, media);
    case "artifact":
      return new Stack([new Line(""), ...(item.text ? [new Wrapped(terminalText(item.text), "", c.secondary)] : []), new ArtifactSlot(media, item.artifact.id, item.artifact.sha256, item.artifact.name)]);
    case "event": {
      if (item.entryKind === "fleet.pack-review" && item.data && typeof item.data === "object" && "proposalId" in item.data) {
        const id = item.data.proposalId;
        if (typeof id === "string")
          return new Wrapped(terminalText(`Pack review ${id}: /pack-review info ${id} (original exact target; operator approval required)`), "▣ ", c.secondary);
      }
      return new Line(c.muted(`── ${item.text} `));
    }
  }
}

export class TranscriptView extends Container {
  private cache = new Map<string, { sig: string; component: Component }>();
  expand = false;
  constructor(private media?: ArtifactCache) { super(); }

  update(items: readonly TranscriptItem[]) {
    const next = new Map<string, { sig: string; component: Component }>();
    this.clear();
    for (const item of items) {
      const key = `${item.kind}:${item.id}`;
      const sig = `${this.expand}|${JSON.stringify(item)}`;
      let entry = this.cache.get(key);
      if (!entry || entry.sig !== sig) {
        if (entry && item.kind === "assistant" && entry.component instanceof AssistantView)
          entry.component.update(item, this.expand);
        else entry = { sig, component: itemComponent(item, this.expand, this.media) };
        entry.sig = sig;
      }
      next.set(key, entry);
      this.addChild(entry.component);
    }
    this.cache = next;
  }

  reset() {
    this.cache.clear();
    this.clear();
  }
}
