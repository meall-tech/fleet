// GitHub inspector panel (issue #200): repository overview, issue/PR browsing
// with details and commenting, all fed by the pack's exposed durable documents.
// The browser never runs `gh` or imports Node modules: it reads the
// github-overview / github-detail documents and starts pack jobs through the
// standard authenticated jobs endpoint.
import fleetTokens from "./fleet-tokens.js";

const escapeHtml = (value) => String(value ?? "").replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]);

/** Only real HTTPS GitHub URLs may become links; anything else renders as text. */
function safeGitHubUrl(url) {
  const value = String(url ?? "");
  return /^https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+(\/(issues|pull|commit)\/[A-Za-z0-9_.-]+)?(#.*)?$/.test(value) ? value : "";
}

const link = (url, text) => {
  const safe = safeGitHubUrl(url);
  return safe ? `<a href="${escapeHtml(safe)}" target="_blank" rel="noopener noreferrer">${escapeHtml(text)}</a>` : escapeHtml(text);
};

/** Cryptographically random idempotency key per comment/refresh intent. */
function actionKey(prefix) {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  const hex = [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
  return `${prefix}-${hex}`;
}

const count = (value) => Number(value ?? 0).toLocaleString();
const shortSha = (sha) => String(sha).slice(0, 7);

class FleetGithubOverview extends HTMLElement {
  static observedAttributes = ["device-id", "session-id", "agent-id"];
  #overview = null;
  #detail = null;
  #error = "";
  #tab = "issues";
  #openNumber = null;
  #commentBusy = false;
  #controller;
  #timer;

  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this.shadowRoot.addEventListener("click", (event) => {
      const action = event.target.closest("[data-action]")?.dataset.action;
      if (action === "refresh") void this.#startJob("github-refresh", { repository: "" }, "refresh");
      if (action === "tab-issues") { this.#tab = "issues"; this.#render(); }
      if (action === "tab-pulls") { this.#tab = "pulls"; this.#render(); }
      if (action === "back") { this.#openNumber = null; this.#render(); }
      const row = event.target.closest("[data-open]");
      if (row && !action) {
        this.#openNumber = Number(row.dataset.open);
        void this.#startJob("github-detail", { repository: this.#overview?.repository?.name ?? "", number: this.#openNumber }, `detail-${this.#openNumber}`);
        this.#render();
      }
      if (action === "comment") void this.#postComment();
    });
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
    const read = async (kind, slot) => {
      if (!device || !session || !agent) { this.#error = "Select an agent to view its GitHub panel."; return; }
      try {
        const response = await fetch(`/api/devices/${encodeURIComponent(device)}/v1/sessions/${encodeURIComponent(session)}/agents/${encodeURIComponent(agent)}/docs/${kind}`, {
          credentials: "same-origin", signal: controller.signal,
        });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error?.message ?? `HTTP ${response.status}`);
        if (result.kind !== kind || !Object.hasOwn(result, "value")) throw new Error(`Invalid ${kind} response`);
        this[slot] = result.value;
        if (kind === "fleet-project-github-issues.github-overview") this.#error = "";
      } catch (error) {
        if (!controller.signal.aborted) this.#error = `${kind.split(".").pop()} unavailable: ${error.message ?? error}`;
      }
    };
    await read("fleet-project-github-issues.github-overview", "#overview");
    await read("fleet-project-github-issues.github-detail", "#detail");
    this.#render();
    if (this.isConnected && !controller.signal.aborted) this.#timer = setTimeout(() => void this.#poll(), 3000);
  }

  async #startJob(job, input, intent) {
    const [device, session, agent] = this.#ids();
    if (!device || !session || !agent) { this.#error = "Select an agent first."; this.#render(); return; }
    const key = actionKey(intent);
    try {
      const response = await fetch(`/api/devices/${encodeURIComponent(device)}/v1/sessions/${encodeURIComponent(session)}/agents/${encodeURIComponent(agent)}/jobs`, {
        method: "POST", credentials: "same-origin",
        headers: { "content-type": "application/json", "Idempotency-Key": key },
        body: JSON.stringify({ job, input }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error?.message ?? `HTTP ${response.status}`);
      this.#error = "";
    } catch (error) {
      this.#error = `Could not start ${job}: ${error.message ?? error}`;
    }
    this.#render();
  }

  async #postComment() {
    if (this.#commentBusy) return;
    const composer = this.shadowRoot.querySelector('[name="comment"]');
    const body = composer?.value?.trim();
    const repository = this.#overview?.repository?.name;
    const number = this.#openNumber;
    if (!body) { this.#error = "Write a comment first."; this.#render(); return; }
    if (!repository || !number) { this.#error = "Open an issue or pull request first."; this.#render(); return; }
    this.#commentBusy = true;
    // A fresh key per click intent: a retry of the same intent may reuse it via
    // the request replay cache, but a new click gets a new key.
    await this.#startJob("github-comment", { repository, number, body, idempotencyKey: actionKey("comment") }, `comment-${number}`);
    if (composer) composer.value = "";
    this.#commentBusy = false;
    this.#render();
  }

  #render() {
    const o = this.#overview;
    const detail = this.#detail;
    const ready = Boolean(o?.ready);
    const repoUrl = o?.repository?.url;
    const selected = this.#openNumber != null && Array.isArray(o?.issues ?? o?.pulls)
      ? [...(o?.issues ?? []), ...(o?.pulls ?? [])].find((row) => row.number === this.#openNumber) : null;

    const glance = ready ? `
      <div class="glance" role="list">
        <span role="listitem"><strong>${count(o.counts.issuesOpen)}</strong> open issues</span>
        <span role="listitem"><strong>${count(o.counts.issuesClosed)}</strong> closed issues</span>
        <span role="listitem"><strong>${count(o.counts.prsDraft)}</strong> draft PRs</span>
        <span role="listitem"><strong>${count(o.counts.prsReady)}</strong> ready PRs</span>
        <span role="listitem"><strong>${count(o.counts.prsClosed)}</strong> closed PRs</span>
      </div>` : "";

    const commits = ready ? `
      <h3>Last commits</h3>
      <ul class="commits">${(o.commits ?? []).map((c) => `<li>${link(c.url, `${shortSha(c.sha)} ${c.title}`)}</li>`).join("") || "<li>No commits found.</li>"}</ul>` : "";

    const rows = (list) => (list ?? []).map((row) => `
      <li><button type="button" data-open="${Number(row.number)}" class="rowbtn">
        <span class="num">#${Number(row.number)}</span>
        <span class="title">${escapeHtml(row.title)}${row.draft ? " <em>(draft)</em>" : ""}</span>
        <span class="state">${escapeHtml(row.state)}</span>
      </button></li>`).join("");

    const tabs = ready ? `
      <div class="tabs" role="tablist">
        <button type="button" role="tab" aria-selected="${this.#tab === "issues"}" data-action="tab-issues">Issues</button>
        <button type="button" role="tab" aria-selected="${this.#tab === "pulls"}" data-action="tab-pulls">Pull requests</button>
      </div>
      <ul class="list">${rows(this.#tab === "issues" ? o.issues : o.pulls) || "<li class=\"hint\">Nothing here.</li>"}</ul>` : "";

    const detailView = this.#openNumber != null ? `
      <div class="detail">
        <button type="button" data-action="back" class="back">← Back to list</button>
        ${selected ? `<h3>${escapeHtml(selected.title)} <span class="hint">#${this.#openNumber} ${escapeHtml(selected.state)}${selected.draft ? " (draft)" : ""}</span></h3>` : `<h3 class="hint">Item #${this.#openNumber}</h3>`}
        ${detail?.ready && detail.number === this.#openNumber ? `
          <pre class="body">${escapeHtml(detail.body || "(no body)")}</pre>
          <h4>Comments (${count(detail.comments?.length)})</h4>
          <ul class="comments">${(detail.comments ?? []).map((c) => `<li><strong>${escapeHtml(c.author)}</strong> <span class="hint">${escapeHtml(c.createdAt)}</span><pre>${escapeHtml(c.body)}</pre></li>`).join("") || "<li class=\"hint\">No comments.</li>"}</ul>
          ${detail.commentable ? `
            <label class="hint" for="gh-comment">Comment as ${escapeHtml(detail.kind === "pull" ? "pull request comment" : "issue comment")}</label>
            <textarea name="comment" id="gh-comment" rows="3" placeholder="Write a comment…"></textarea>
            <button type="button" data-action="comment" class="fleet-primary" ${this.#commentBusy ? "disabled" : ""}>Post comment</button>`
          : `<p class="hint">This item is not open; commenting is disabled.</p>`}`
        : `<p class="hint" role="status">${this.#commentBusy ? "Loading details…" : "Loading details… (the detail job runs on the core)"}</p>`}
      </div>` : "";

    this.shadowRoot.innerHTML = `<style>
${fleetTokens}
      :host{display:block;font:inherit;color:inherit;min-width:0;max-width:100%;line-height:1.5}
      *,*::before,*::after{box-sizing:border-box;margin:0}
      section{display:grid;gap:12px;min-width:0;padding:16px;border:1px solid var(--line);border-radius:12px;background:var(--surface)}
      h2,h3,h4{margin:0;font-family:var(--font-title,inherit);font-weight:650;line-height:1.3;overflow-wrap:anywhere}
      h2{font-size:1rem}h3{font-size:.9rem}h4{font-size:.85rem}
      p,.hint{margin:0;color:var(--secondary);font-size:.8rem;overflow-wrap:anywhere}
      a{color:var(--accent)}
      .head{display:flex;align-items:flex-start;justify-content:space-between;gap:8px;flex-wrap:wrap}
      button{font:inherit;font-weight:500;color:inherit;background:transparent;border:1px solid var(--line);border-radius:7px;padding:6px 11px;cursor:pointer}
      button:hover:not(:disabled){border-color:var(--accent)}
      button:focus-visible,a:focus-visible,textarea:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
      button:disabled{opacity:.55;cursor:not-allowed}
      .glance{display:flex;flex-wrap:wrap;gap:8px 14px;font-size:.8rem;color:var(--secondary)}
      .glance strong{color:var(--foreground);font-size:1rem}
      .commits,.list,.comments{margin:0;padding:0;list-style:none;display:grid;gap:6px;min-width:0}
      .commits li,.list li,.comments li{min-width:0;overflow-wrap:anywhere}
      .list .rowbtn{display:grid;grid-template-columns:auto 1fr auto;gap:8px;align-items:baseline;width:100%;text-align:left;padding:6px 8px}
      .list .num{font-family:"IBM Plex Mono",monospace;font-size:.75rem;color:var(--secondary)}
      .list .state{font-size:.72rem;color:var(--secondary);text-transform:uppercase;letter-spacing:.03em}
      .tabs{display:flex;gap:6px}
      .tabs button[aria-selected="true"]{border-color:var(--accent);color:var(--accent)}
      pre{margin:0;min-width:0;max-width:100%;white-space:pre-wrap;overflow-wrap:anywhere;font-family:"IBM Plex Mono",monospace;font-size:.75rem}
      .detail{display:grid;gap:8px;border-top:1px solid var(--line);padding-top:10px}
      textarea{width:100%;font:inherit;color:inherit;background:var(--surface-2,var(--elevated,#202426));border:1px solid var(--line);border-radius:7px;padding:7px 10px;resize:vertical}
      .error{color:var(--danger);font-size:.8rem}
      .back{justify-self:start}
      @media(max-width:480px){section{padding:12px}.list .rowbtn{grid-template-columns:auto 1fr}}
    </style><section class="fleet-pack" aria-label="GitHub panel">
      <div class="head">
        <h2>${ready ? link(repoUrl, o.repository.name) : "GitHub"}</h2>
        <button type="button" data-action="refresh">Refresh</button>
      </div>
      ${this.#error ? `<p class="error" role="alert">${escapeHtml(this.#error)}</p>` : ""}
      ${ready ? `<p class="hint">${escapeHtml(o.repository.description || "(no description)")}</p>` : `<p class="hint" role="status">No overview yet. Select an agent, then press Refresh to collect repository state with gh on the core.</p>`}
      ${glance}
      ${commits}
      ${detailView || tabs}
    </section>`;
  }
}

if (!customElements.get("fleet-github-overview")) customElements.define("fleet-github-overview", FleetGithubOverview);
export const panels = { "github-overview": "fleet-github-overview" };
