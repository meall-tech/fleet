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
    const all = body ? body.split("\n") : [];
    if (this.call.details !== undefined) all.push(`Details: ${terminalText(JSON.stringify(this.call.details))}`);
    if (this.call.diagnostics?.length) all.push(`Diagnostics: ${terminalText(JSON.stringify(this.call.diagnostics))}`);
    if (this.call.droppedBytes || this.call.droppedLines)
      all.push(`Output omitted: ${this.call.droppedBytes ?? 0} bytes, ${this.call.droppedLines ?? 0} lines`);
    if (this.call.summary?.error) all.push(`Error: ${terminalText(this.call.summary.error)}`);
    if (!all.length) return [head];
    const shown = this.expand ? all : all.slice(-TAIL);
    const gutter = c.muted("  │ ");
    const lines = this.expand
      ? shown.flatMap((l) => (l ? wrapTextWithAnsi(l, Math.max(1, width - 4)) : [""]))
      : shown;
    const out = [head, ...lines.map((l) => truncateToWidth(gutter + (s === "error" ? c.err(l) : l), width))];
    if (all.length > shown.length)
      out.splice(1, 0, truncateToWidth(c.muted(`  │ … ${all.length - shown.length} earlier lines (ctrl+o)`), width));
    return out;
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
      } else parts.push(toolComponent(block.call, expand, this.media));
    });
    if (item.streaming && !item.blocks.length) parts.push(new Line(c.muted("…")));
    if (item.error) parts.push(new Line(c.err(`! ${item.error}`)));
    this.parts = parts;
  }
}

export function itemComponent(item: TranscriptItem, expand: boolean, media?: ArtifactCache): Component {
  switch (item.kind) {
    case "user":
      return new Stack([new Line(""), new Wrapped(item.text, c.user("› "), c.user), ...(item.images ?? []).map((image) => new WireImageSlot(media, image)), ...referenceComponents(item.text, media)]);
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
