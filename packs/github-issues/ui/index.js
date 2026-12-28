// GitHub inspector panel (issues #200 and #204): repository overview, issue/PR
// browsing with details and commenting, all fed by the pack's exposed durable
// documents. The revamp (#204) adds Linear-inspired triage affordances: stat
// cards, colored state chips, open/closed filtering with grouped sections,
// label chips, relative updated times and keyboard navigation (j/k/Enter/Esc).
// The browser never runs `gh` or imports Node modules: it reads the
// github-overview / github-detail documents and starts pack jobs through the
// standard authenticated jobs endpoint. Pure formatting lives in format.js.
import fleetTokens from "./fleet-tokens.js";
import { OVERVIEW_KIND, DETAIL_KIND, createDocsStore, readDoc } from "./docs.js";
import { renderMarkdown } from "./markdown.js";
import {
  escapeHtml, safeGitHubUrl, link, count, shortSha,
  relativeTime, stateChip, filterRows, groupRows, nextCursor, labelColor,
  commitGraph,
} from "./format.js";

// Cryptographically random idempotency key per comment/refresh intent.
function actionKey(prefix) {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  const hex = [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
  return `${prefix}-${hex}`;
}

const FILTERS = {
  issues: [
    { value: "open", label: "Open" },
    { value: "closed", label: "Closed" },
    { value: "all", label: "All" },
  ],
  pulls: [
    { value: "open", label: "Active" },
    { value: "draft", label: "Draft" },
    { value: "closed", label: "Closed" },
    { value: "all", label: "All" },
  ],
};

class FleetGithubOverview extends HTMLElement {
  static observedAttributes = ["device-id", "session-id", "agent-id"];
  #docs = createDocsStore();
  #tab = "issues";
  #filters = { issues: "open", pulls: "open" };
  #openNumber = null;
  #cursor = -1;
  #visible = [];
  #commentBusy = false;
  #commentNote = "";
  #draftComment = "";
  #autoStarted = false;
  #pending = { refresh: 0, detail: 0 };
  #controller;
  #timer;

  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this.shadowRoot.addEventListener("click", (event) => {
      const action = event.target.closest("[data-action]")?.dataset.action;
      if (action === "refresh") void this.#refresh();
      if (action === "tab-issues") { this.#tab = "issues"; this.#cursor = -1; this.#render(); }
      if (action === "tab-pulls") { this.#tab = "pulls"; this.#cursor = -1; this.#render(); }
      if (action === "filter") {
        this.#filters[this.#tab] = event.target.closest("[data-action]").dataset.value;
        this.#cursor = -1;
        this.#render();
      }
      if (action === "back") { this.#openNumber = null; this.#commentNote = ""; this.#render(); }
      const row = event.target.closest("[data-open]");
      if (row && !action) {
        this.#cursor = Number(row.dataset.index ?? -1);
        this.#openNumber = Number(row.dataset.open);
        this.#commentNote = "";
        void this.#openDetail(this.#openNumber);
      }
      if (action === "comment") void this.#postComment();
    });
    this.shadowRoot.addEventListener("input", (event) => {
      if (event.target.matches?.("[name='comment']")) this.#draftComment = event.target.value;
    });
    this.shadowRoot.addEventListener("keydown", (event) => this.#keydown(event));
  }

  #keydown(event) {
    if (event.target instanceof HTMLTextAreaElement || event.target instanceof HTMLInputElement) return;
    const list = this.#visible;
    if (this.#openNumber != null) {
      if (event.key === "Escape") { event.preventDefault(); this.#openNumber = null; this.#commentNote = ""; this.#render(); }
      return;
    }
    if (!list.length) return;
    if (event.key === "j" || event.key === "ArrowDown" || event.key === "k" || event.key === "ArrowUp") {
      event.preventDefault();
      const delta = event.key === "j" || event.key === "ArrowDown" ? 1 : -1;
      this.#cursor = nextCursor(this.#cursor, delta, list.length);
      this.#render();
      const target = this.shadowRoot.querySelector(`[data-index="${this.#cursor}"]`);
      target?.focus();
      target?.scrollIntoView({ block: "nearest" });
    } else if (event.key === "Enter") {
      const number = this.#cursor >= 0 ? list[this.#cursor] : null;
      if (number != null) { event.preventDefault(); this.#openNumber = number; this.#commentNote = ""; void this.#openDetail(number); }
    } else if (event.key === "Escape") {
      this.#cursor = -1;
      this.#render();
    }
  }

  connectedCallback() { this.#connect(); }
  attributeChangedCallback() { if (this.isConnected) this.#connect(); }
  disconnectedCallback() { this.#controller?.abort(); clearTimeout(this.#timer); }

  #ids() {
    return ["device-id", "session-id", "agent-id"].map((name) => this.getAttribute(name));
  }

  #connect() {
    this.#controller?.abort();
    clearTimeout(this.#timer);
    this.#poll();
  }

  async #poll() {
    const [device, session, agent] = this.#ids();
    const controller = new AbortController();
    this.#controller = controller;
    const docs = this.#docs;
    if (!device || !session || !agent) {
      docs.overview = null;
      docs.detail = null;
      docs.missingSelection();
      this.#render();
      return;
    }
    const base = `/api/devices/${encodeURIComponent(device)}/v1/sessions/${encodeURIComponent(session)}/agents/${encodeURIComponent(agent)}/docs/`;
    await readDoc(docs, OVERVIEW_KIND, fetch, `${base}${OVERVIEW_KIND}`, { signal: controller.signal });
    await readDoc(docs, DETAIL_KIND, fetch, `${base}${DETAIL_KIND}`, { signal: controller.signal });
    // Settle pending intents once their document arrives; a stuck intent (no
    // document within two minutes) clears itself so controls are usable again.
    const now = Date.now();
    if (docs.overview?.ready || now - this.#pending.refresh > 120000) this.#pending.refresh = 0;
    if ((docs.detail?.ready && docs.detail.number === this.#openNumber) || now - this.#pending.detail > 120000) this.#pending.detail = 0;
    // Auto-load: a panel opened on a session without a snapshot collects one
    // once per mount instead of waiting for a manual Refresh click.
    if (!docs.overview?.ready && !docs.error && !this.#autoStarted) {
      this.#autoStarted = true;
      void this.#refresh();
    }
    this.#render();
    if (this.isConnected && !controller.signal.aborted) this.#timer = setTimeout(() => void this.#poll(), 3000);
  }

  /** Refresh explicitly or automatically: prefer the viewed repository, else let the job resolve the checkout origin. */
  async #refresh() {
    if (this.#pending.refresh) return;
    const name = this.#docs.overview?.repository?.name;
    this.#pending.refresh = Date.now();
    this.#render();
    const started = await this.#startJob("github-refresh", name ? { repository: name } : {}, "refresh");
    if (!started) this.#pending.refresh = 0;
    this.#render();
  }

  async #openDetail(number) {
    this.#pending.detail = Date.now();
    this.#render();
    const started = await this.#startJob("github-detail", { repository: this.#docs.overview?.repository?.name ?? "", number }, `detail-${number}`);
    if (!started) this.#pending.detail = 0;
    this.#render();
  }

  async #startJob(job, input, intent) {
    const [device, session, agent] = this.#ids();
    if (!device || !session || !agent) { this.#docs.error = "Select an agent first."; this.#render(); return; }
    const key = actionKey(intent);
    try {
      const response = await fetch(`/api/devices/${encodeURIComponent(device)}/v1/sessions/${encodeURIComponent(session)}/agents/${encodeURIComponent(agent)}/jobs`, {
        method: "POST", credentials: "same-origin",
        headers: { "content-type": "application/json", "Idempotency-Key": key },
        body: JSON.stringify({ job, input }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error?.message ?? `HTTP ${response.status}`);
      this.#docs.error = "";
      return true;
    } catch (error) {
      this.#docs.error = `Could not start ${job}: ${error.message ?? error}`;
      return false;
    } finally {
      this.#render();
    }
  }

  async #postComment() {
    if (this.#commentBusy) return;
    const body = this.#draftComment.trim();
    const repository = this.#docs.overview?.repository?.name;
    const number = this.#openNumber;
    if (!body) { this.#docs.error = "Write a comment first."; this.#render(); return; }
    if (!repository || !number) { this.#docs.error = "Open an issue or pull request first."; this.#render(); return; }
    this.#commentBusy = true;
    this.#commentNote = "";
    // A fresh key per click intent: a retry of the same intent may reuse it via
    // the request replay cache, but a new click gets a new key.
    const started = await this.#startJob("github-comment", { repository, number, body, idempotencyKey: actionKey("comment") }, `comment-${number}`);
    // The composer text is kept (not cleared) until the core confirms: if the
    // job start fails the draft survives, and after acceptance the marker-
    // deduplicated comment job can replay the same key safely.
    if (started) this.#commentNote = "Comment job started; it will appear in the detail view once the core confirms the post.";
    this.#commentBusy = false;
    this.#render();
  }

  #statCard(value, label, tone) {
    return `<div class="stat" role="listitem"><span class="dot dot-${tone}" aria-hidden="true"></span><span class="stat-text"><span class="stat-num">${count(value)}</span><span class="stat-label">${escapeHtml(label)}</span></span></div>`;
  }

  #graphHtml(o) {
    const commits = o.commits ?? [];
    if (!commits.length) return "";
    // Open PR heads join the graph as branch tips pointing at their head commit.
    const prHeads = (o.pulls ?? []).filter((row) => row.state === "open" && row.headSha)
      .map((row) => ({ name: `PR #${Number(row.number)}${row.draft ? " (draft)" : ""}`, sha: row.headSha, url: row.url }));
    const branches = [...(o.branches ?? []).map((branch) => ({ ...branch, url: `${(o.repository?.url ?? "").replace(/\/$/, "")}/tree/${encodeURIComponent(branch.name)}` })), ...prHeads];
    const graph = commitGraph(commits, branches);
    const edges = graph.edges.map((edge) => edge.curve
      ? `<path d="M ${edge.x1} ${edge.y1} C ${edge.x1} ${(edge.y1 + edge.y2) / 2}, ${edge.x2} ${(edge.y1 + edge.y2) / 2}, ${edge.x2} ${edge.y2}" />`
      : `<path d="M ${edge.x1} ${edge.y1} L ${edge.x2} ${edge.y2}" />`).join("");
    const dots = graph.dots.map((dot, index) => {
      const safe = safeGitHubUrl(dot.pull?.url ?? "");
      const popRows = [
        `<strong>${escapeHtml(dot.kind === "branch" ? dot.branch : dot.title)}</strong>`,
        dot.kind === "commit"
          ? `<span class="popmono">${escapeHtml(shortSha(dot.sha))}</span>${dot.author ? ` · ${escapeHtml(dot.author)}` : ""}${dot.date ? ` · ${escapeHtml(relativeTime(dot.date, Date.now()))}` : ""}`
          : `<span class="popmono">${escapeHtml(shortSha(dot.sha))}</span>`,
        dot.pull && safe ? link(safe, `PR #${Number(dot.pull.number)}`) : "",
      ].filter(Boolean);
      return `<div class="dotbtn" style="left:${dot.x}px;top:${dot.y}px" tabindex="0" aria-label="${escapeHtml(dot.kind === "branch" ? `branch ${dot.branch}` : dot.title)}">
        <span class="gdot gdot-${dot.kind}" style="${dot.kind === "branch" ? `border-color:${labelColor(dot.branch)[1]}` : ""}"></span>
        <div class="pop" role="tooltip">${popRows.join("")}${dot.kind === "branch" ? `<span class="pophint">branch tip</span>` : ""}</div>
      </div>`;
    }).join("");
    return `<div class="graph" role="img" aria-label="Commit graph of the recent commits">
      <svg width="${graph.width}" height="${graph.height}" viewBox="0 0 ${graph.width} ${graph.height}">${edges}</svg>
      ${dots}
    </div>`;
  }

  #labelChips(labels) {
    return `<span class="labels">${(labels ?? []).map((name) => {
      const [background, foreground] = labelColor(name);
      return `<span class="chip-label" style="background:${background};color:${foreground}">${escapeHtml(name)}</span>`;
    }).join("")}</span>`;
  }

  #rowButton(row, index) {
    const chip = stateChip(row);
    const updated = relativeTime(row.updatedAt, Date.now());
    return `<button type="button" data-open="${Number(row.number)}" data-index="${index}" tabindex="-1" class="rowbtn${this.#cursor === index ? " focused" : ""}">
      <span class="rowhead">
        <span class="chip chip-${chip.tone}">${escapeHtml(chip.label)}${row.draft && chip.tone !== "draft" ? " · draft" : ""}</span>
        <span class="num">#${Number(row.number)}</span>
        <span class="title">${escapeHtml(row.title)}</span>
        <span class="rowright">
          ${(row.labels ?? []).length ? this.#labelChips(row.labels) : ""}
          ${updated ? `<span class="meta" title="${escapeHtml(row.updatedAt ?? "")}">${escapeHtml(updated)}</span>` : ""}
        </span>
      </span>
    </button>`;
  }

  #list(list) {
    if (!list?.length) return `<li class="hint">Nothing here.</li>`;
    return list.map((row, index) => `<li>${this.#rowButton(row, index)}</li>`).join("");
  }

  #filteredRows() {
    const o = this.#docs.overview;
    const source = this.#tab === "issues" ? o?.issues : o?.pulls;
    return filterRows(source, this.#filters[this.#tab]);
  }

  #listView() {
    const o = this.#docs.overview;
    const active = this.#filteredRows();
    const sections = groupRows(this.#docs.overview?.[this.#tab === "issues" ? "issues" : "pulls"], this.#filters[this.#tab]);
    // Sections reuse the same filter, so each row maps back to its flattened index.
    this.#visible = active.map((row) => Number(row.number));
    const body = sections.filter((section) => section.rows.length)
      .map((section) => `
        ${section.label ? `<li class="group"><span class="dot dot-${section.key}" aria-hidden="true"></span>${escapeHtml(section.label)}</li>` : ""}
        ${section.rows.map((row) => {
          const index = active.findIndex((candidate) => candidate === row);
          return `<li>${this.#rowButton(row, index)}</li>`;
        }).join("")}
      `).join("") || `<li class="hint">Nothing matches this filter.</li>`;
    const filters = FILTERS[this.#tab].map((option) => `
      <button type="button" data-action="filter" data-value="${option.value}" class="filter${this.#filters[this.#tab] === option.value ? " active" : ""}"
        aria-pressed="${this.#filters[this.#tab] === option.value}">${option.label}</button>`).join("");
    return `
      <div class="toolbar">
        <div class="tabs" role="tablist">
          <button type="button" role="tab" aria-selected="${this.#tab === "issues"}" data-action="tab-issues"><span class="dot dot-tab-issues" aria-hidden="true"></span>Issues</button>
          <button type="button" role="tab" aria-selected="${this.#tab === "pulls"}" data-action="tab-pulls"><span class="dot dot-tab-pulls" aria-hidden="true"></span>Pull requests</button>
        </div>
        <div class="filters" role="group" aria-label="Filter by state">${filters}</div>
      </div>
      <ul class="list" tabindex="0" aria-label="j/k to move, Enter to open, Esc to clear">${body}</ul>
      <p class="hint keys"><kbd>j</kbd><kbd>k</kbd> move · <kbd>Enter</kbd> open · <kbd>Esc</kbd> clear</p>`;
  }

  #render() {
    const o = this.#docs.overview;
    const detail = this.#docs.detail;
    const error = this.#docs.error;
    const detailError = this.#docs.detailError;
    const ready = Boolean(o?.ready);
    const repoUrl = o?.repository?.url;
    const selected = this.#openNumber != null && Array.isArray(o?.issues) && Array.isArray(o?.pulls)
      ? [...(o?.issues ?? []), ...(o?.pulls ?? [])].find((row) => row.number === this.#openNumber) : null;

    const stats = ready ? `
      <div class="stats" role="list">
        ${this.#statCard(o.counts.issuesOpen, "Open issues", "open")}
        ${this.#statCard(o.counts.issuesClosed, "Closed issues", "closed")}
        ${this.#statCard(o.counts.prsDraft, "Draft PRs", "draft")}
        ${this.#statCard(o.counts.prsReady, "Ready PRs", "ready")}
        ${this.#statCard(o.counts.prsClosed, "Closed PRs", "closed")}
      </div>` : "";

    const commits = ready ? `
      <div class="block">
        <h3 class="block-title">Recent commits</h3>
        ${this.#graphHtml(o)}
        <ul class="commits">${(o.commits ?? []).map((c) => `
          <li><span class="sha">${escapeHtml(shortSha(c.sha))}</span><span class="commit-title">${link(c.url, c.title ?? "")}${c.pull ? ` <span class="hint">· ${link(c.pull.url, `PR #${Number(c.pull.number)}`)}</span>` : ""}</span></li>`).join("") || "<li class=\"hint\">No commits found.</li>"}</ul>
      </div>` : "";

    const detailView = this.#openNumber != null ? `
      <div class="detail">
        <button type="button" data-action="back" class="back">← Back to list</button>
        ${selected ? `<h3><span class="chip chip-${stateChip(selected).tone}">${escapeHtml(stateChip(selected).label)}</span> ${escapeHtml(selected.title)}
          <span class="hint">#${this.#openNumber}${selected.draft ? " · draft" : ""}</span></h3>
          ${this.#labelChips(selected.labels)}
          <p class="hint">${selected.updatedAt ? `updated ${escapeHtml(relativeTime(selected.updatedAt, Date.now()))}` : ""} ${safeGitHubUrl(selected.url) ? `· ${link(selected.url, "view on GitHub")}` : ""}</p>`
        : `<h3 class="hint">Item #${this.#openNumber}</h3>`}
        ${detail?.ready && detail.number === this.#openNumber ? `
          <div class="md body" tabindex="0">${renderMarkdown(detail.body) || "<p class=\"hint\">(no body)</p>"}</div>
          <h4 class="block-title">Comments (${count(detail.comments?.length)})</h4>
          <ul class="comments">${(detail.comments ?? []).map((c) => `<li class="comment">
            <div class="comment-head"><strong>${escapeHtml(c.author)}</strong><span class="hint">${escapeHtml(c.createdAt ?? "")}</span></div>
            <div class="md">${renderMarkdown(c.body) || "<p class=\"hint\">(empty)</p>"}</div></li>`).join("") || "<li class=\"hint\">No comments.</li>"}</ul>
          ${detail.commentable ? `
            <label class="hint" for="gh-comment">Comment as ${escapeHtml(detail.kind === "pull" ? "pull request comment" : "issue comment")}</label>
            <textarea name="comment" id="gh-comment" rows="3" placeholder="Write a comment…">${escapeHtml(this.#draftComment)}</textarea>
            <button type="button" data-action="comment" class="fleet-primary" ${this.#commentBusy ? "disabled" : ""}>Post comment</button>`
          : `<p class="hint">This item is not open; commenting is disabled.</p>`}`
        : `<p class="hint" role="status"><span class="spin" aria-hidden="true"></span> Loading details… (the detail job runs on the core)</p>`}
        ${detailError ? `<p class="error" role="alert">${escapeHtml(detailError)}</p>` : ""}
        ${this.#commentNote ? `<p class="hint" role="status">${escapeHtml(this.#commentNote)}</p>` : ""}
      </div>` : "";

    this.shadowRoot.innerHTML = `<style>
${fleetTokens}
      :host{display:block;height:100%;min-height:0;font:inherit;color:inherit;min-width:0;max-width:100%;line-height:1.5}
      *,*::before,*::after{box-sizing:border-box;margin:0}
      section{display:flex;flex-direction:column;gap:14px;height:100%;min-height:0;width:100%;min-width:0;padding:0;border:none;background:transparent;box-shadow:none;border-radius:0}
      h2,h3,h4{margin:0;font-family:var(--font-title,inherit);font-weight:650;line-height:1.35;overflow-wrap:anywhere}
      h2{font-size:1.05rem;letter-spacing:-.01em}h3{font-size:.95rem}h4{font-size:.85rem}
      p,.hint{margin:0;color:var(--muted-foreground,var(--secondary));font-size:.8rem;overflow-wrap:anywhere}
      a{color:var(--accent);text-decoration-thickness:1px;text-underline-offset:2px}
      kbd{font-family:"IBM Plex Mono",monospace;font-size:.68rem;color:var(--muted-foreground,var(--secondary));background:var(--surface-2,var(--elevated));border:1px solid var(--line);border-bottom-width:2px;border-radius:4px;padding:0 4px;margin:0 1px}
      .head{display:flex;align-items:flex-start;justify-content:space-between;gap:8px;flex-wrap:wrap}
      button{font:inherit;font-weight:550;color:inherit;background:var(--elevated);border:1px solid var(--line);border-radius:7px;padding:6px 11px;cursor:pointer;transition:border-color var(--duration-fast) var(--ease-standard),color var(--duration-fast) var(--ease-standard),background var(--duration-fast) var(--ease-standard)}
      button:hover:not(:disabled){border-color:rgb(var(--accent-rgb) / .55);color:var(--accent)}
      button:focus-visible,a:focus-visible,textarea:focus-visible,.list:focus-visible,.md:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
      button:disabled{opacity:.55;cursor:not-allowed}
      .stats{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:8px}
      .stat{display:flex;align-items:center;gap:9px;padding:10px 12px;background:var(--surface-2,var(--elevated));border:1px solid var(--line);border-radius:var(--radius-lg,11px);box-shadow:var(--shadow-1);min-width:0}
      .stat .dot{width:8px;height:8px;flex:none}
      .stat-text{display:grid;gap:1px;min-width:0}
      .stat-num{font-size:1.15rem;font-weight:700;letter-spacing:-.01em;line-height:1.1;color:var(--foreground);font-variant-numeric:tabular-nums}
      .stat-label{font-size:.68rem;font-weight:560;color:var(--muted-foreground,var(--secondary));white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
      .dot{display:inline-block;width:7px;height:7px;border-radius:50%;flex:none}
      .dot-open,.dot-tab-issues{background:var(--success)}
      .dot-closed{background:rgb(var(--border-rgb) / .4)}
      .dot-draft{background:var(--warn)}
      .dot-ready,.dot-tab-pulls{background:var(--accent)}
      .dot-unknown{background:rgb(var(--border-rgb) / .4)}
      .block{display:grid;gap:6px;min-width:0}
      .block-title{font-size:.72rem;font-weight:680;text-transform:uppercase;letter-spacing:.06em;color:var(--muted-foreground,var(--secondary))}
      .commits,.list,.comments{margin:0;padding:0;list-style:none;display:grid;gap:4px;min-width:0}
      .commits{gap:0}
      .commits li{display:flex;align-items:baseline;gap:10px;min-width:0;padding:5px 4px;border-bottom:1px solid rgb(var(--border-rgb) / .07)}
      .commits li:last-child{border-bottom:none}
      .commits .sha{font-family:"IBM Plex Mono",monospace;font-size:.72rem;color:var(--accent);background:rgb(var(--accent-rgb) / .09);border-radius:5px;padding:1px 6px;flex:none}
      .commits .commit-title{min-width:0;overflow-wrap:anywhere;font-size:.82rem}
      .commits .commit-title a{color:var(--foreground);text-decoration:none}
      .commits .commit-title a:hover{color:var(--accent);text-decoration:underline}
      .graph{position:relative;overflow-x:auto;overflow-y:hidden;padding:6px 2px;min-width:0}
      .graph svg{display:block;pointer-events:none}
      .graph svg path{fill:none;stroke:rgb(var(--border-rgb) / .4);stroke-width:1.6}
      .dotbtn{position:absolute;transform:translate(-50%,-50%);width:18px;height:18px;display:grid;place-items:center;cursor:pointer;z-index:2}
      .gdot{width:9px;height:9px;border-radius:50%;background:var(--accent);border:2px solid var(--surface);box-shadow:0 0 0 1px rgb(var(--accent-rgb) / .5);transition:transform var(--duration-fast) var(--ease-standard)}
      .gdot-branch{background:var(--surface);border:2px solid var(--accent)}
      .dotbtn:hover .gdot,.dotbtn:focus-visible .gdot{transform:scale(1.35)}
      .dotbtn:focus-visible{outline:2px solid var(--accent);outline-offset:2px;border-radius:8px}
      .pop{display:none;position:absolute;bottom:calc(100% + 10px);left:50%;transform:translateX(-50%);width:220px;padding:9px 11px;background:var(--elevated);border:1px solid var(--line);border-radius:var(--radius,8px);box-shadow:var(--shadow-2);font-size:.74rem;line-height:1.5;color:var(--foreground);z-index:5;text-align:left;pointer-events:none}
      .pop strong{display:block;font-weight:640;margin-bottom:2px;overflow-wrap:anywhere}
      .popmono{font-family:"IBM Plex Mono",monospace;font-size:.7rem;color:var(--accent)}
      .pophint{display:block;margin-top:3px;color:var(--muted-foreground,var(--secondary));font-size:.66rem}
      .dotbtn:hover .pop,.dotbtn:focus-visible .pop,.dotbtn:focus-within .pop{display:block}
      .graph:hover .graph-svg,.graph:focus-within .graph-svg{overflow:visible}
      .list{gap:6px;flex:1 1 auto;min-height:0;overflow:visible;padding:2px;align-content:start}
      .list li{min-width:0}
      .list .group{margin-top:4px}
      /* Fleet's shared button tokens (.fleet-pack button) out-specify a plain
         class, so the row grid must re-assert its own layout explicitly. */
      .fleet-pack button.rowbtn{display:grid;justify-content:flex-start;align-items:stretch;gap:5px;width:100%;text-align:left;padding:9px 10px;background:transparent;border:1px solid transparent;border-radius:var(--radius,8px);box-shadow:none}
      .rowbtn:hover:not(:disabled){background:var(--hover);color:inherit;border-color:var(--line)}
      .rowbtn.focused{background:rgb(var(--accent-rgb) / .1);border-color:rgb(var(--accent-rgb) / .5);color:inherit}
      .rowhead{display:flex;align-items:center;gap:9px;min-width:0}
      .rowhead .chip{flex:none}
      .rowhead .num{font-family:"IBM Plex Mono",monospace;font-size:.72rem;color:var(--muted-foreground,var(--secondary));white-space:nowrap;flex:none}
      .rowright{margin-left:auto;display:flex;align-items:center;gap:8px;flex:none;min-width:0;flex-wrap:wrap;justify-content:flex-end}
      .rowright .meta{font-size:.7rem;color:var(--muted-foreground,var(--secondary));white-space:nowrap;flex:none}
      .rowbtn .title{flex:1 1 auto;min-width:0;font-weight:560;color:var(--foreground);font-size:.85rem;line-height:1.45;overflow-wrap:anywhere;white-space:normal;text-align:left}
      .group{display:flex;align-items:center;gap:6px;font-size:.68rem;font-weight:680;text-transform:uppercase;letter-spacing:.05em;color:var(--muted-foreground,var(--secondary));padding:8px 2px 2px}
      .chip{display:inline-flex;align-items:center;font-size:.66rem;font-weight:660;text-transform:uppercase;letter-spacing:.04em;padding:2.5px 9px;border-radius:999px;border:1px solid var(--line);white-space:nowrap;vertical-align:baseline;line-height:1.5}
      .chip-open{color:var(--success);border-color:rgb(var(--success-rgb) / .55);background:rgb(var(--success-rgb) / .07)}
      .chip-draft{color:var(--warn);border-color:rgb(var(--warn-rgb) / .55);background:rgb(var(--warn-rgb) / .07)}
      .chip-closed{color:var(--muted-foreground,var(--secondary))}
      .chip-ready{color:var(--accent);border-color:rgb(var(--accent-rgb) / .55);background:rgb(var(--accent-rgb) / .07)}
      .chip-unknown{color:var(--muted-foreground,var(--secondary))}
      .labels{display:inline-flex;gap:4px;flex-wrap:wrap}
      .chip-label{font-size:.64rem;font-weight:600;padding:2px 7px;border-radius:999px;white-space:nowrap}
      .toolbar{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}
      .tabs,.filters{display:flex;gap:2px;background:var(--surface-2,var(--elevated));border:1px solid var(--line);border-radius:9px;padding:3px}
      .tabs button,.filters .filter{border:none;background:transparent;box-shadow:none;padding:4px 10px;font-size:.74rem;font-weight:560;border-radius:6px;color:var(--muted-foreground,var(--secondary))}
      .tabs button[aria-selected="true"]{background:var(--elevated-2,var(--elevated));color:var(--accent);box-shadow:var(--shadow-1)}
      .tabs button{display:inline-flex;align-items:center;gap:6px}
      .filters .filter.active{background:var(--elevated-2,var(--elevated));color:var(--foreground);box-shadow:var(--shadow-1)}
      .keys{opacity:.85;padding-top:2px}
      .detail{display:grid;gap:12px;border-top:1px solid var(--line);padding-top:14px;justify-items:start}
      .detail h3{justify-self:stretch;display:flex;align-items:baseline;gap:10px;flex-wrap:wrap}
      .detail h3 .chip{flex:none;transform:translateY(-1px)}
      .detail .labels{margin-top:2px}
      .detail .hint{margin-top:0}
      .detail .back{margin-bottom:2px}
      textarea{width:100%;font:inherit;color:inherit;background:var(--surface-2,var(--elevated,#202426));border:1px solid var(--line);border-radius:7px;padding:7px 10px;resize:vertical}
      .error{color:var(--danger);font-size:.8rem}
      .back{justify-self:start}
      .spin{display:inline-block;width:.8em;height:.8em;border:2px solid var(--line);border-top-color:var(--accent);border-radius:50%;animation:gh-spin .8s linear infinite;vertical-align:-.1em}
      @keyframes gh-spin{to{transform:rotate(360deg)}}
      @media (prefers-reduced-motion: reduce){.spin{animation-duration:2.4s}}
      .md{min-width:0;max-width:100%;font-size:.82rem;line-height:1.6;overflow-wrap:anywhere;color:var(--foreground)}
      .md.body{background:var(--surface-2,var(--elevated));border:1px solid var(--line);border-radius:var(--radius,8px);padding:10px 12px}
      .md p{margin:0 0 .7em}
      .md p:last-child{margin-bottom:0}
      .md h3,.md h4,.md h5,.md h6{margin:.6em 0 .35em;font-size:.9rem}
      .md ul,.md ol{margin:0 0 .7em;padding-left:1.3em;display:grid;gap:.25em}
      .md blockquote{margin:0 0 .7em;padding:.35em .8em;border-left:3px solid rgb(var(--accent-rgb) / .5);color:var(--muted-foreground,var(--secondary))}
      .md hr{border:none;border-top:1px solid var(--line);margin:.8em 0}
      .md code{font-family:"IBM Plex Mono",monospace;font-size:.76em;background:var(--elevated);border:1px solid var(--line);border-radius:4px;padding:.08em .35em}
      .md pre{margin:0 0 .7em;padding:.6em .8em;background:var(--elevated);border:1px solid var(--line);border-radius:var(--radius,8px);overflow:auto;max-width:100%}
      .md pre code{background:transparent;border:none;padding:0;white-space:pre;font-size:.76rem}
      .comment{display:grid;gap:6px;padding:8px 0;border-bottom:1px solid rgb(var(--border-rgb) / .07);min-width:0}
      .comment:last-child{border-bottom:none}
      .comment-head{display:flex;align-items:baseline;gap:8px;flex-wrap:wrap}
      .comment .md{background:var(--surface-2,var(--elevated));border:1px solid var(--line);border-radius:var(--radius,8px);padding:8px 10px}
      @media(max-width:900px){.stats{grid-template-columns:repeat(3,minmax(0,1fr))}}
      @media(max-width:768px){.stats{grid-template-columns:repeat(2,minmax(0,1fr))}.stat{padding:8px 10px}.rowbtn{padding:8px}.rowhead{flex-wrap:wrap;row-gap:4px}.rowright{margin-left:0}}
      @media(max-width:480px){section{gap:12px}.stats{grid-template-columns:repeat(2,minmax(0,1fr))}}
    </style><section class="fleet-pack" aria-label="GitHub panel">
    </style><section class="fleet-pack" aria-label="GitHub panel">
      <div class="head">
        <h2>${ready ? link(repoUrl, o.repository.name) : "GitHub"}</h2>
        <button type="button" data-action="refresh" ${this.#pending.refresh ? "disabled aria-busy=\"true\"" : ""}>${this.#pending.refresh ? '<span class="spin" aria-hidden="true"></span> Refreshing…' : "Refresh"}</button>
      </div>
      ${error ? `<p class="error" role="alert">${escapeHtml(error)}</p>` : ""}
      ${ready ? `<p class="hint">${escapeHtml(o.repository.description || "(no description)")}</p>` : this.#pending.refresh ? `<p class="hint" role="status"><span class="spin" aria-hidden="true"></span> Collecting repository state with gh on the core…</p>` : `<p class="hint" role="status">No overview yet. Select an agent, then press Refresh to collect repository state with gh on the core.</p>`}
      ${this.#openNumber == null ? `${stats}${commits}` : ""}
      ${detailView || this.#listView()}
    </section>`;
  }
}

if (!customElements.get("fleet-github-overview")) customElements.define("fleet-github-overview", FleetGithubOverview);
export const panels = { "github-overview": "fleet-github-overview" };
