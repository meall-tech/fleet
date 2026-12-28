// Pure formatting helpers for the GitHub inspector panel (issue #204).
// Extracted from the web component so node --test can cover escaping, URL
// safety, state filtering, grouping and relative time without a browser.
// The component stays responsible for rendering and event wiring only.

export const escapeHtml = (value) => String(value ?? "").replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]);

/** Only real HTTPS GitHub URLs may become links; anything else renders as text. */
export function safeGitHubUrl(url) {
  const value = String(url ?? "");
  return /^https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+(\/(issues|pull|commit)\/[A-Za-z0-9_.-]+)?(#.*)?$/.test(value) ? value : "";
}

export const link = (url, text) => {
  const safe = safeGitHubUrl(url);
  return safe ? `<a href="${escapeHtml(safe)}" target="_blank" rel="noopener noreferrer">${escapeHtml(text)}</a>` : escapeHtml(text);
};

export const count = (value) => Number(value ?? 0).toLocaleString();
export const shortSha = (sha) => sha == null ? "" : String(sha).slice(0, 7);

/** Compact relative time from an ISO timestamp; empty string when unusable. */
export function relativeTime(iso, now = Date.now()) {
  const time = Date.parse(iso);
  if (!Number.isFinite(time)) return "";
  const seconds = Math.round((now - time) / 1000);
  if (seconds < 60) return "just now";
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.round(hours / 24);
  if (days < 7) return `${days}d ago`;
  const date = new Date(time);
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}-${String(date.getUTCDate()).padStart(2, "0")}`;
}

/** State chip for one issue/PR row: {key,label,tone}. Merged/review data is not in the document. */
export function stateChip(row) {
  const state = String(row?.state ?? "");
  if (state !== "open" && state !== "closed") return { key: "unknown", label: state || "unknown", tone: "unknown" };
  if (state === "closed") return { key: "closed", label: "Closed", tone: "closed" };
  if (row?.draft) return { key: "draft", label: "Draft", tone: "draft" };
  return { key: "open", label: "Open", tone: "open" };
}

/** Filters a row list by state; every unknown value falls back to all rows. */
export function filterRows(rows, filter) {
  const list = Array.isArray(rows) ? rows : [];
  if (filter === "open") return list.filter((row) => String(row?.state ?? "") === "open");
  if (filter === "closed") return list.filter((row) => String(row?.state ?? "") === "closed");
  if (filter === "draft") return list.filter((row) => String(row?.state ?? "") === "open" && Boolean(row?.draft));
  if (filter === "ready") return list.filter((row) => String(row?.state ?? "") === "open" && !row?.draft);
  return list;
}

/** Group filtered rows into labeled sections: one section, or Open/Closed (and Draft for pulls) under "all". */
export function groupRows(rows, filter) {
  const list = filterRows(rows, filter);
  if (filter !== "all") return [{ key: "list", label: "", rows: list }];
  const order = ["open", "draft", "closed", "unknown"];
  const groups = new Map();
  for (const row of list) {
    const chip = stateChip(row);
    if (!groups.has(chip.key)) groups.set(chip.key, []);
    groups.get(chip.key).push(row);
  }
  return [...groups.entries()]
    .sort((a, b) => order.indexOf(a[0]) - order.indexOf(b[0]))
    .map(([key, groupRows]) => ({ key, label: stateChip({ state: key === "unknown" ? "" : key === "draft" ? "open" : key, draft: key === "draft" }).label, rows: groupRows }));
}

/** Move the keyboard cursor by delta and clamp it to the row count. */
export function nextCursor(cursor, delta, length) {
  if (!length) return -1;
  if (cursor < 0) return delta >= 0 ? 0 : length - 1;
  return Math.min(length - 1, Math.max(0, cursor + delta));
}

// Deterministic label chip colors: GitHub label data in the overview document
// carries names only, so color is derived from the name hash. Same label name
// always gets the same pair, which is enough for at-a-glance triage.
const LABEL_PALETTE = [
  ["hsl(152 55% 26%)", "hsl(152 70% 88%)"],
  ["hsl(210 55% 30%)", "hsl(210 80% 88%)"],
  ["hsl(280 45% 34%)", "hsl(280 70% 90%)"],
  ["hsl(25 60% 30%)", "hsl(25 85% 88%)"],
  ["hsl(0 50% 32%)", "hsl(0 80% 90%)"],
  ["hsl(190 50% 28%)", "hsl(190 80% 88%)"],
  ["hsl(330 45% 32%)", "hsl(330 75% 90%)"],
  ["hsl(60 45% 28%)", "hsl(60 80% 90%)"],
];

export function labelColor(name) {
  const text = String(name ?? "");
  if (!text) return LABEL_PALETTE[0];
  let hash = 0;
  for (let i = 0; i < text.length; i++) hash = (hash * 31 + text.charCodeAt(i)) >>> 0;
  return LABEL_PALETTE[hash % LABEL_PALETTE.length];
}

// Horizontal commit-graph strip for the panel (operator follow-up): nodes for
// the recent commits (one straight lane) and for branch tips that point at a
// visible commit (offset lanes), plus edges from each node to its parent
// commit. Pure layout math so node --test can cover it; the component only
// renders the returned coordinates.

export const GRAPH_SPACING_X = 56;
export const GRAPH_LANE_Y = 17;

/** One layout pass over commits + branch tips. Missing data degrades gracefully. */
export function commitGraph(commits, branches = [], options = {}) {
  const list = Array.isArray(commits) ? commits : [];
  const tips = Array.isArray(branches) ? branches : [];
  const spacing = options.spacingX ?? GRAPH_SPACING_X;
  const laneY = options.laneY ?? GRAPH_LANE_Y;
  const colOf = new Map(list.map((commit, index) => [String(commit.sha ?? ""), index]));
  // Branch tips (and open PR heads) that point at a visible commit get a lane.
  const tipNodes = [];
  for (const tip of tips) {
    if (!tip?.name || !tip?.sha) continue;
    const col = colOf.get(String(tip.sha));
    if (col === undefined) continue;
    const offset = Math.ceil((tipNodes.length + 1) / 2) * (tipNodes.length % 2 === 0 ? -1 : 1);
    if (Math.abs(offset) > 2) break; // keep the strip readable
    tipNodes.push({ tip, col, lane: offset });
  }
  const height = (Math.max(0, ...tipNodes.map(({ lane }) => Math.abs(lane))) * laneY) * 2 + laneY * 2;
  const midY = height / 2;
  const dots = [];
  const edges = [];
  const point = (col, lane) => ({ x: col * spacing + spacing / 2, y: midY + lane * laneY });
  for (let index = 0; index < list.length; index++) {
    const commit = list[index];
    dots.push({ ...point(index, 0), kind: "commit", sha: String(commit.sha ?? ""), title: String(commit.title ?? ""), author: String(commit.author ?? ""), date: String(commit.date ?? ""), pull: commit.pull ?? null, branch: "" });
    const parentCol = colOf.get(String(commit.parents?.[0] ?? ""));
    if (parentCol !== undefined && parentCol > index) {
      const from = point(index, 0), to = point(parentCol, 0);
      edges.push({ x1: from.x, y1: from.y, x2: to.x, y2: to.y });
    }
  }
  for (const { tip, col, lane } of tipNodes) {
    const at = point(col, lane), base = point(col, 0);
    dots.push({ ...at, kind: "branch", sha: String(tip.sha), title: `branch ${tip.name}`, author: "", date: "", pull: tip.pull ?? null, branch: String(tip.name) });
    edges.push({ x1: at.x, y1: at.y, x2: base.x, y2: base.y, curve: true });
  }
  return { width: Math.max(1, list.length) * spacing, height, dots, edges };
}
