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
import {
  escapeHtml, safeGitHubUrl, link, count, shortSha,
  relativeTime, stateChip, filterRows, groupRows, nextCursor, labelColor,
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
    return `<div class="stat" role="listitem"><span class="dot dot-${tone}" aria-hidden="true"></span><span class="stat-num">${count(value)}</span><span class="stat-label">${escapeHtml(label)}</span></div>`;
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
      <span class="chip chip-${chip.tone}"><span class="dot dot-${chip.tone}" aria-hidden="true"></span>${escapeHtml(chip.label)}${row.draft && chip.tone !== "draft" ? " · draft" : ""}</span>
      <span class="num">#${Number(row.number)}</span>
      <span class="title">${escapeHtml(row.title)}</span>
      ${this.#labelChips(row.labels)}
      <span class="meta">${updated ? `updated ${escapeHtml(updated)}` : ""}</span>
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
          <button type="button" role="tab" aria-selected="${this.#tab === "issues"}" data-action="tab-issues">Issues</button>
          <button type="button" role="tab" aria-selected="${this.#tab === "pulls"}" data-action="tab-pulls">Pull requests</button>
        </div>
        <div class="filters" role="group" aria-label="Filter by state">${filters}</div>
      </div>
      <ul class="list" tabindex="0" aria-label="j/k to move, Enter to open, Esc to clear">${body}</ul>
      <p class="hint keys">j / k move focus · Enter opens · Esc clears</p>`;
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
        ${this.#statCard(o.counts.issuesOpen, "open issues", "open")}
        ${this.#statCard(o.counts.issuesClosed, "closed issues", "closed")}
        ${this.#statCard(o.counts.prsDraft, "draft PRs", "draft")}
        ${this.#statCard(o.counts.prsReady, "ready PRs", "ready")}
        ${this.#statCard(o.counts.prsClosed, "closed PRs", "closed")}
      </div>` : "";

    const commits = ready ? `
      <h3>Last commits</h3>
      <ul class="commits">${(o.commits ?? []).map((c) => `<li>${link(c.url, `${shortSha(c.sha)} ${c.title}`)}</li>`).join("") || "<li>No commits found.</li>"}</ul>` : "";

    const detailView = this.#openNumber != null ? `
      <div class="detail">
        <button type="button" data-action="back" class="back">← Back to list</button>
        ${selected ? `<h3><span class="chip chip-${stateChip(selected).tone}"><span class="dot dot-${stateChip(selected).tone}" aria-hidden="true"></span>${escapeHtml(stateChip(selected).label)}</span> ${escapeHtml(selected.title)}
          <span class="hint">#${this.#openNumber}${selected.draft ? " · draft" : ""}</span></h3>
          ${this.#labelChips(selected.labels)}
          <p class="hint">${selected.updatedAt ? `updated ${escapeHtml(relativeTime(selected.updatedAt, Date.now()))}` : ""} ${safeGitHubUrl(selected.url) ? `· ${link(selected.url, "view on GitHub")}` : ""}</p>`
        : `<h3 class="hint">Item #${this.#openNumber}</h3>`}
        ${detail?.ready && detail.number === this.#openNumber ? `
          <pre class="body">${escapeHtml(detail.body || "(no body)")}</pre>
          <h4>Comments (${count(detail.comments?.length)})</h4>
          <ul class="comments">${(detail.comments ?? []).map((c) => `<li><strong>${escapeHtml(c.author)}</strong> <span class="hint">${escapeHtml(c.createdAt)}</span><pre>${escapeHtml(c.body)}</pre></li>`).join("") || "<li class=\"hint\">No comments.</li>"}</ul>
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
      :host{display:block;font:inherit;color:inherit;min-width:0;max-width:100%;line-height:1.5}
      *,*::before,*::after{box-sizing:border-box;margin:0}
      section{display:grid;gap:12px;min-width:0;padding:16px;border:1px solid var(--line);border-radius:12px;background:var(--surface);box-shadow:var(--shadow-1)}
      h2,h3,h4{margin:0;font-family:var(--font-title,inherit);font-weight:650;line-height:1.35;overflow-wrap:anywhere}
      h2{font-size:1.05rem;letter-spacing:-.01em}h3{font-size:.95rem}h4{font-size:.85rem}
      p,.hint{margin:0;color:var(--muted-foreground,var(--secondary));font-size:.8rem;overflow-wrap:anywhere}
      a{color:var(--accent);text-decoration-thickness:1px;text-underline-offset:2px}
      .head{display:flex;align-items:flex-start;justify-content:space-between;gap:8px;flex-wrap:wrap}
      button{font:inherit;font-weight:550;color:inherit;background:var(--elevated);border:1px solid var(--line);border-radius:7px;padding:6px 11px;cursor:pointer;transition:border-color var(--duration-fast) var(--ease-standard),color var(--duration-fast) var(--ease-standard),background var(--duration-fast) var(--ease-standard)}
      button:hover:not(:disabled){border-color:rgb(var(--accent-rgb) / .55);color:var(--accent)}
      button:focus-visible,a:focus-visible,textarea:focus-visible,.list:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
      button:disabled{opacity:.55;cursor:not-allowed}
      .stats{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:8px}
      .stat{display:grid;gap:2px;justify-items:start;padding:10px 12px;background:var(--surface-2,var(--elevated));border:1px solid var(--line);border-radius:var(--radius-lg,11px);box-shadow:var(--shadow-1)}
      .stat-num{font-size:1.2rem;font-weight:680;letter-spacing:-.01em;color:var(--foreground)}
      .stat-label{font-size:.72rem;color:var(--muted-foreground,var(--secondary))}
      .dot{display:inline-block;width:.55em;height:.55em;border-radius:50%;vertical-align:.02em;margin-right:.35em}
      .dot-open{background:var(--success)}
      .dot-closed{background:rgb(var(--border-rgb) / .45)}
      .dot-draft{background:var(--warn)}
      .dot-ready{background:var(--accent)}
      .dot-unknown{background:rgb(var(--border-rgb) / .45)}
      .commits,.list,.comments{margin:0;padding:0;list-style:none;display:grid;gap:6px;min-width:0}
      .commits li,.list li,.comments li{min-width:0;overflow-wrap:anywhere}
      .list{gap:4px;max-height:26rem;overflow:auto;padding:2px}
      .rowbtn{display:grid;grid-template-columns:auto auto minmax(0,1fr) auto auto;gap:6px 10px;align-items:center;width:100%;text-align:left;padding:7px 10px;background:transparent;border:1px solid transparent;border-radius:var(--radius,8px);box-shadow:none}
      .rowbtn:hover:not(:disabled){background:var(--hover);color:inherit;border-color:var(--line)}
      .rowbtn.focused{background:rgb(var(--accent-rgb) / .1);border-color:rgb(var(--accent-rgb) / .5);color:inherit}
      .rowbtn .title{font-weight:560;color:var(--foreground);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      .rowbtn .num{font-family:"IBM Plex Mono",monospace;font-size:.72rem;color:var(--muted-foreground,var(--secondary))}
      .rowbtn .meta{font-size:.72rem;color:var(--muted-foreground,var(--secondary));text-align:right;white-space:nowrap}
      .group{display:flex;align-items:center;gap:6px;font-size:.7rem;font-weight:650;text-transform:uppercase;letter-spacing:.05em;color:var(--muted-foreground,var(--secondary));padding:6px 2px 2px}
      .chip{display:inline-flex;align-items:center;gap:4px;font-size:.68rem;font-weight:640;text-transform:uppercase;letter-spacing:.04em;padding:2px 8px;border-radius:999px;border:1px solid var(--line);white-space:nowrap}
      .chip-open{color:var(--success);border-color:rgb(var(--success-rgb) / .4)}
      .chip-draft{color:var(--warn);border-color:rgb(var(--warn-rgb) / .4)}
      .chip-closed{color:var(--muted-foreground,var(--secondary))}
      .chip-ready{color:var(--accent);border-color:rgb(var(--accent-rgb) / .4)}
      .chip-unknown{color:var(--muted-foreground,var(--secondary))}
      .labels{display:inline-flex;gap:4px;flex-wrap:wrap;justify-self:end}
      .chip-label{font-size:.66rem;font-weight:600;padding:2px 7px;border-radius:999px;white-space:nowrap}
      .toolbar{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}
      .tabs{display:flex;gap:6px}
      .tabs button[aria-selected="true"]{border-color:rgb(var(--accent-rgb) / .7);color:var(--accent);background:rgb(var(--accent-rgb) / .08)}
      .filters{display:flex;gap:4px;background:var(--surface-2,var(--elevated));border:1px solid var(--line);border-radius:9px;padding:3px}
      .filters .filter{border:none;background:transparent;box-shadow:none;padding:3px 9px;font-size:.74rem;border-radius:6px;color:var(--muted-foreground,var(--secondary))}
      .filters .filter.active{background:var(--elevated-2,var(--elevated));color:var(--foreground);box-shadow:var(--shadow-1)}
      .keys{opacity:.8}
      pre{margin:0;min-width:0;max-width:100%;white-space:pre-wrap;overflow-wrap:anywhere;font-family:"IBM Plex Mono",monospace;font-size:.75rem}
      .detail{display:grid;gap:8px;border-top:1px solid var(--line);padding-top:10px;justify-items:start}
      .detail h3{justify-self:stretch}
      textarea{width:100%;font:inherit;color:inherit;background:var(--surface-2,var(--elevated,#202426));border:1px solid var(--line);border-radius:7px;padding:7px 10px;resize:vertical}
      .error{color:var(--danger);font-size:.8rem}
      .back{justify-self:start}
      .spin{display:inline-block;width:.8em;height:.8em;border:2px solid var(--line);border-top-color:var(--accent);border-radius:50%;animation:gh-spin .8s linear infinite;vertical-align:-.1em}
      @keyframes gh-spin{to{transform:rotate(360deg)}}
      @media (prefers-reduced-motion: reduce){.spin{animation-duration:2.4s}}
      @media(max-width:900px){.stats{grid-template-columns:repeat(3,minmax(0,1fr))}}
      @media(max-width:768px){.rowbtn{grid-template-columns:auto auto minmax(0,1fr);grid-template-areas:"chip num title" "chip num labels" "chip num meta";row-gap:2px}
        .rowbtn .chip{grid-area:chip}.rowbtn .num{grid-area:num}.rowbtn .title{grid-area:title}.rowbtn .labels{grid-area:labels;justify-self:start}.rowbtn .meta{grid-area:meta;text-align:left}}
      @media(max-width:480px){section{padding:12px}.stats{grid-template-columns:repeat(2,minmax(0,1fr))}.stat{padding:8px 10px}.list{max-height:none}}
    </style><section class="fleet-pack" aria-label="GitHub panel">
      <div class="head">
        <h2>${ready ? link(repoUrl, o.repository.name) : "GitHub"}</h2>
        <button type="button" data-action="refresh" ${this.#pending.refresh ? "disabled aria-busy=\"true\"" : ""}>${this.#pending.refresh ? '<span class="spin" aria-hidden="true"></span> Refreshing…' : "Refresh"}</button>
      </div>
      ${error ? `<p class="error" role="alert">${escapeHtml(error)}</p>` : ""}
      ${ready ? `<p class="hint">${escapeHtml(o.repository.description || "(no description)")}</p>` : this.#pending.refresh ? `<p class="hint" role="status"><span class="spin" aria-hidden="true"></span> Collecting repository state with gh on the core…</p>` : `<p class="hint" role="status">No overview yet. Select an agent, then press Refresh to collect repository state with gh on the core.</p>`}
      ${stats}
      ${commits}
      ${detailView || this.#listView()}
    </section>`;
  }
}

if (!customElements.get("fleet-github-overview")) customElements.define("fleet-github-overview", FleetGithubOverview);
export const panels = { "github-overview": "fleet-github-overview" };
