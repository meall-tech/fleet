import type { PackProposal } from "../../fleet-sdk/src/pack-workflow.ts";
import type { App } from "./app.ts";
import { matchesKey, truncateToWidth, wrapTextWithAnsi, type Component } from "@earendil-works/pi-tui";
import { terminalText } from "./artifacts.ts";

/** Reviews must remain inspectable at narrow widths, including the entire hash. */
export class ReviewPanel implements Component {
  private offset = 0;
  private count = 0;
  private height = 1;
  constructor(private lines: string[], private close: () => void, private changed: () => void) {}
  render(width: number) {
    const rows = this.lines.flatMap((line) => line.split("\n").flatMap((part) => part ? wrapTextWithAnsi(terminalText(part), Math.max(1, width)) : [""]));
    this.height = Math.max(1, Math.floor((process.stdout.rows || 24) * 0.65) - 1);
    this.count = rows.length;
    this.offset = Math.max(0, Math.min(this.offset, rows.length - this.height));
    return [...rows.slice(this.offset, this.offset + this.height), truncateToWidth(`↑↓ / pgup pgdn scroll · ${this.offset + 1}-${Math.min(rows.length, this.offset + this.height)}/${rows.length} · esc close`, width)];
  }
  handleInput(data: string) {
    if (matchesKey(data, "escape") || matchesKey(data, "enter") || data === "q") return this.close();
    if (matchesKey(data, "up")) this.offset--;
    else if (matchesKey(data, "down")) this.offset++;
    else if (matchesKey(data, "pageUp")) this.offset -= this.height;
    else if (matchesKey(data, "pageDown")) this.offset += this.height;
    else if (matchesKey(data, "home")) this.offset = 0;
    else if (matchesKey(data, "end")) this.offset = this.count;
    else return;
    this.changed();
  }
  invalidate() {}
}

/** Plain text deliberately: candidate validation output is untrusted, not trusted evidence. */
export function proposalLines(proposal: PackProposal): string[] {
  const { manifest, validation } = proposal;
  return [
    `Pack review ${proposal.id} · ${proposal.status}`,
    `${manifest.title} (${manifest.id}) v${manifest.version}`,
    ...(proposal.replaces ? [`Update: v${proposal.replaces.version} → v${manifest.version}`, `Previous SHA-256: ${proposal.replaces.archiveSha256}`] : []),
    `SHA-256: ${proposal.sha256}`,
    `Archive bytes: ${proposal.size}`,
    `Exact target: session ${proposal.sessionId} / agent ${proposal.agentId}`,
    `Scope: install on this core; ${proposal.activate ? `activate ${manifest.activation}-scoped pack` : "do not activate pack"}`,
    `Agent extension selection: ${JSON.stringify(proposal.extensions)}`,
    `Created: ${proposal.createdAt}`,
    ...(proposal.decidedAt ? [`Decided: ${proposal.decidedAt}`] : []),
    ...(proposal.note ? [`Decision note: ${proposal.note}`] : []),
    ...(proposal.error ? [`Application error: ${proposal.error}`] : []),
    "",
    `Compatibility: ${JSON.stringify(manifest.compatibility ?? null)}`,
    `Dependencies: ${JSON.stringify(manifest.requires ?? [])}`,
    "Declared access (not a sandbox; approved code runs with core authority):",
    ...(manifest.access?.length ? manifest.access.map((access) => `  ${access.kind}: ${access.description}; targets ${JSON.stringify(access.targets ?? [])}`) : ["  No access declarations"]),
    "",
    `Static validation: ${validation.static.status}`,
    ...validation.static.errors.map((error) => `  ERROR: ${error}`),
    ...validation.static.warnings.map((warning) => `  WARNING: ${warning}`),
    `Runtime validation: ${validation.runtime.status}${validation.runtime.isolation ? ` (${validation.runtime.isolation})` : ""}`,
    ...(validation.runtime.reason ? [`  ${validation.runtime.reason}`] : []),
    ...(validation.runtime.exitCode !== undefined ? [`  Exit: ${validation.runtime.exitCode}`] : []),
    ...(validation.runtime.output ? ["Candidate stdout/stderr (untrusted):", validation.runtime.output] : []),
    "",
    `Approval: /pack-review approve ${proposal.id} ${proposal.sha256} [note]`,
    `Decline: /pack-review decline ${proposal.id} [note]`,
    "Decisions and application failures are persisted by the core. esc close",
  ].map(terminalText);
}
type ReviewApp = Pick<App, "client" | "overlay" | "closeOverlay" | "flash"> & { tui: Pick<App["tui"], "requestRender"> };
export async function reviewCommand(app: ReviewApp, arg: string): Promise<void> {
  const [action = "list", id, ...rest] = arg.split(/\s+/).filter(Boolean);
  const client = app.client;
  const base = "/v1/packs/proposals";
  if (action === "list") {
    if (id) throw new Error("Usage: /pack-review [list|info ID|approve ID SHA256 [note]|decline ID [note]]");
    const proposals = await client.request<PackProposal[]>("GET", base);
    if (app.client !== client) return;
    const lines = ["Pack reviews on this core (all exact agent targets)", ""];
    for (const proposal of proposals) lines.push(`${proposal.id} · ${proposal.status} · ${proposal.manifest.id} v${proposal.manifest.version}`, `  ${proposal.sessionId}/${proposal.agentId} · ${proposal.sha256}`);
    if (!proposals.length) lines.push("No pack reviews.");
    lines.push("", "/pack-review info ID · esc close");
    app.overlay(new ReviewPanel(lines, () => app.closeOverlay(), () => app.tui.requestRender()));
    return;
  }
  if (!["info", "approve", "decline"].includes(action) || !id)
    throw new Error("Usage: /pack-review [list|info ID|approve ID SHA256 [note]|decline ID [note]]");
  const path = `${base}/${encodeURIComponent(id)}`;
  let proposal = await client.request<PackProposal>("GET", path);
  if (app.client !== client) return;
  if (action === "approve" || action === "decline") {
    const sha256 = action === "approve" ? rest.shift() : undefined;
    if (action === "approve" && (!sha256 || sha256 !== proposal.sha256))
      throw new Error("Approval requires the exact SHA-256 shown by /pack-review info ID");
    proposal = await client.request<PackProposal>("POST", `${path}/decision`, { approved: action === "approve", ...(sha256 ? { sha256 } : {}), ...(rest.length ? { note: rest.join(" ") } : {}) });
    if (app.client === client) app.flash(`Pack review ${terminalText(proposal.id)}: ${proposal.status}${proposal.error ? ` · ${terminalText(proposal.error)}` : ""}`, proposal.status === "failed");
  }
  if (app.client !== client) return;
  const lines = proposalLines(proposal);
  app.overlay(new ReviewPanel(lines, () => app.closeOverlay(), () => app.tui.requestRender()));
}
