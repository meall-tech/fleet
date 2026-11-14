const escapeHtml = (value) => String(value ?? "").replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]);
const apiPath = (deviceId, path) => `/api/devices/${encodeURIComponent(deviceId)}/v1/${path}`;

class FleetProactiveDashboard extends HTMLElement {
  static observedAttributes = ["device-id", "session-id"];
  #state;
  #error = "";
  #busy = false;
  #timer;
  #refreshing = false;

  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this.shadowRoot.addEventListener("click", (event) => void this.#click(event));
  }
  connectedCallback() {
    void this.#refresh();
    this.#timer = setInterval(() => void this.#refresh(), 3000);
  }
  disconnectedCallback() {
    clearInterval(this.#timer);
  }
  attributeChangedCallback() {
    if (this.isConnected) void this.#refresh();
  }
  async #request(path, options) {
    const response = await fetch(apiPath(this.getAttribute("device-id"), path), {
      credentials: "same-origin",
      ...options,
      headers: { "content-type": "application/json", ...options?.headers },
    });
    const body = await response.json().catch(() => undefined);
    if (!response.ok) throw new Error(body?.error?.message ?? `${response.status} ${response.statusText}`);
    return body;
  }
  async #refresh() {
    const deviceId = this.getAttribute("device-id");
    if (!deviceId || this.#refreshing) return;
    this.#refreshing = true;
    try {
      this.#state = await this.#request("proactive/state");
      this.#error = "";
    } catch (error) {
      this.#error = error instanceof Error ? error.message : String(error);
    } finally {
      this.#refreshing = false;
      this.#render();
    }
  }
  async #click(event) {
    const button = event.target.closest("button[data-action]");
    if (!button || this.#busy) return;
    this.#busy = true;
    this.#error = "";
    this.#render();
    try {
      if (button.dataset.action === "automation") {
        await this.#request("packs/proactive-ops", {
          method: "PATCH",
          body: JSON.stringify({ enabled: !this.#state?.enabled }),
        });
        await this.#refresh();
      } else {
        const sessionId = this.getAttribute("session-id");
        if (!sessionId) throw new Error("Select a session before opening a Proactive Ops agent.");
        const kind = button.dataset.action === "ops-desk" ? "ops-desk" : "incident";
        const body = { kind, ...(kind === "incident" ? { incidentId: button.dataset.incident } : {}) };
        const agent = await this.#request(`sessions/${encodeURIComponent(sessionId)}/proactive/agents`, {
          method: "POST",
          body: JSON.stringify(body),
        });
        if (!Number.isSafeInteger(agent?.id)) throw new Error("Core returned an invalid agent ID.");
        this.dispatchEvent(new CustomEvent("fleet-navigate-agent", {
          bubbles: true,
          composed: true,
          detail: { deviceId: this.getAttribute("device-id"), sessionId, agentId: agent.id },
        }));
      }
    } catch (error) {
      this.#error = error instanceof Error ? error.message : String(error);
    } finally {
      this.#busy = false;
      this.#render();
    }
  }
  #render() {
    const state = this.#state;
    const logs = [...(state?.logs ?? [])].reverse();
    const incidents = [...(state?.incidents ?? [])].sort((a, b) => b.updatedAt - a.updatedAt);
    const logRows = logs.length
      ? logs.map((row) => `<article class="log"><strong>${escapeHtml(row.severity)} · ${escapeHtml(row.service)}</strong><span>${escapeHtml(row.message || row.errorType || row.route)}</span></article>`).join("")
      : '<p class="empty">No demo log entries yet.</p>';
    const incidentRows = incidents.length
      ? incidents.map((incident) => `<button class="incident" data-action="incident" data-incident="${escapeHtml(incident.id)}" ${this.#busy ? "disabled" : ""}><header><strong>${escapeHtml(incident.id)} · ${escapeHtml(incident.title)}</strong><span class="tag">${escapeHtml(incident.deploy?.status === "awaiting_approval" ? "approval needed" : String(incident.status ?? "").replaceAll("_", " "))}</span></header><span>${escapeHtml(incident.summary || incident.service)}</span><small>${escapeHtml(incident.service)} · Open incident agent</small></button>`).join("")
      : '<p class="empty">No incidents opened.</p>';
    const statusError = this.#error || state?.error;
    this.shadowRoot.innerHTML = `<style>
      :host{display:block;min-width:0;color:var(--fg,#e5e7eb);font:inherit}
      *{box-sizing:border-box} .panel{display:grid;gap:14px;min-width:0;padding:2px}
      h2,h3,p{margin:0} h2{font-size:1.05rem} h3{font-size:.9rem;margin-bottom:7px}
      .heading{display:flex;justify-content:space-between;align-items:center}.tag{font-size:.72rem;color:var(--muted,#9ca3af);border:1px solid var(--border,#374151);border-radius:999px;padding:2px 8px;white-space:nowrap}
      .section{min-width:0;border:1px solid var(--border,#374151);border-radius:9px;padding:12px;background:var(--surface,#171a1f)}
      .hint,.empty,small{color:var(--muted,#9ca3af);font-size:.8rem;line-height:1.45}.hint{margin-top:9px}.error{color:var(--error,#f87171);font-size:.82rem;overflow-wrap:anywhere}
      button{font:inherit;color:inherit}.action{margin-top:10px;border:1px solid var(--border,#4b5563);background:transparent;border-radius:7px;padding:7px 10px;cursor:pointer}.action:hover,.incident:hover{border-color:var(--accent,#6bbf91)}button:disabled{opacity:.55;cursor:wait}
      .feed{max-height:220px;overflow:auto;display:grid;gap:7px}.log{display:grid;gap:3px;border-bottom:1px solid var(--border,#30343b);padding:5px 0;font-size:.78rem;overflow-wrap:anywhere}.log strong{font-size:.75rem}.incident-list{display:grid;gap:8px;min-width:0}.incident{display:grid;gap:7px;text-align:left;border:1px solid var(--border,#374151);background:transparent;border-radius:8px;padding:10px;cursor:pointer;min-width:0;overflow-wrap:anywhere}.incident header{display:flex;justify-content:space-between;gap:8px;align-items:flex-start}.incident header strong{min-width:0}.incident small{font-size:.72rem}
    </style><section class="panel"><div class="heading"><h2>Proactive operations</h2><span class="tag">${state?.enabled ? "active" : "inactive"}</span></div>${statusError ? `<p class="error" role="alert">${escapeHtml(statusError)}</p>` : ""}<section class="section"><h3>Automation</h3><p class="hint">${state?.enabled ? "Active" : "Inactive"} · Demo log ingestion and Jev incident detection. Rollout is simulated and approval-gated.</p><button class="action" data-action="automation" ${!state || this.#busy ? "disabled" : ""}>${this.#busy ? "Working…" : state?.enabled ? "Pause automation" : "Activate automation"}</button></section><section class="section"><h3>Ops manager</h3><button class="action" data-action="ops-desk" ${this.#busy || !this.getAttribute("session-id") ? "disabled" : ""}>Open Ops manager agent</button></section><section class="section"><h3>Live log and verdict feed <span class="tag">${logs.length}</span></h3><div class="feed">${logRows}</div></section><section class="section"><h3>Incidents <span class="tag">${incidents.length}</span></h3><div class="incident-list">${incidentRows}</div></section><p class="hint">Logs are demo/mock inputs. Rollout is simulated; no external deployment occurs.</p></section>`;
  }
}

if (!customElements.get("fleet-proactive-dashboard")) customElements.define("fleet-proactive-dashboard", FleetProactiveDashboard);
export const panels = { "proactive-dashboard": "fleet-proactive-dashboard" };
class FleetProactiveReview extends HTMLElement {
  static observedAttributes = ["device-id", "session-id"];
  #data = {};
  #incident;
  #review;
  #error = "";
  #busy = false;
  #timer;
  #loading = false;
  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this.shadowRoot.addEventListener("click", (event) => void this.#click(event));
  }

  set data(value) {
    this.#data = value && typeof value === "object" ? value : {};
    void this.#refresh();
  }
  get data() { return this.#data; }
  connectedCallback() {
    this.#render();
    void this.#refresh();
    this.#timer = setInterval(() => void this.#refresh(), 2000);
  }
  disconnectedCallback() { clearInterval(this.#timer); }
  attributeChangedCallback() { if (this.isConnected) void this.#refresh(); }
  async #request(path, options) {
    const response = await fetch(apiPath(this.getAttribute("device-id"), path), {
      credentials: "same-origin",
      ...options,
      headers: { "content-type": "application/json", ...options?.headers },
    });
    const body = await response.json().catch(() => undefined);
    if (!response.ok) throw new Error(body?.error?.message ?? `${response.status} ${response.statusText}`);
    return body;
  }
  async #refresh() {
    const id = this.#data?.incidentId;
    const device = this.getAttribute("device-id");
    if (!id || !device || this.#loading) return;
    this.#loading = true;
    try {
      const [incident, review] = await Promise.all([
        this.#request(`proactive/incidents/${encodeURIComponent(id)}`),
        this.#request(`proactive/incidents/${encodeURIComponent(id)}/review`),
      ]);
      this.#incident = incident;
      this.#review = review;
      this.#error = "";
    } catch (error) {
      this.#error = error instanceof Error ? error.message : String(error);
    } finally {
      this.#loading = false;
      this.#render();
    }
  }
  async #click(event) {
    const button = event.target.closest("button[data-approved]");
    if (!button || this.#busy) return;
    this.#busy = true;
    this.#error = "";
    this.#render();
    try {
      const session = this.getAttribute("session-id");
      const id = this.#data?.incidentId;
      if (!session || !id) throw new Error("This review has no session context.");
      const incident = await this.#request(`sessions/${encodeURIComponent(session)}/proactive/incidents/${encodeURIComponent(id)}/decision`, {
        method: "POST",
        body: JSON.stringify({ approved: button.dataset.approved === "true" }),
      });
      this.#incident = incident;
    } catch (error) {
      this.#error = error instanceof Error ? error.message : String(error);
    } finally {
      this.#busy = false;
      this.#render();
    }
  }
  #render() {
    const data = this.#data ?? {};
    const incident = this.#incident;
    const review = this.#review;
    const text = (value) => escapeHtml(value);
    const label = (value) => text(String(value ?? "").replaceAll("_", " "));
    const state = incident?.deploy?.status;
    this.shadowRoot.innerHTML = `<style>
      :host{display:block;min-width:0;color:var(--fg,#e5e7eb);font:inherit}*{box-sizing:border-box}
      section{display:grid;gap:10px;padding:14px;border:1px solid var(--border,#374151);border-radius:10px;background:var(--surface,#171a1f);overflow-wrap:anywhere}
      header{display:grid;gap:4px}header>div{display:flex;flex-wrap:wrap;justify-content:space-between;gap:8px}header span,header small,p.hint{color:var(--muted,#9ca3af)}
      p{margin:0}pre{max-height:240px;overflow:auto;margin:6px 0 0;padding:9px;border:1px solid var(--border,#374151);border-radius:6px;background:var(--surface,#171a1f);white-space:pre-wrap;overflow-wrap:anywhere}
      details{display:grid;gap:8px}summary{cursor:pointer}.actions{display:flex;flex-wrap:wrap;gap:8px}
      button{font:inherit;color:inherit;border:1px solid var(--border,#4b5563);background:transparent;border-radius:7px;padding:7px 10px;cursor:pointer}
      button.primary{background:var(--accent,#387b5a);border-color:var(--accent,#387b5a)}button:disabled{opacity:.55;cursor:wait}
      .error{color:var(--error,#f87171)}
    </style><section><header><div><strong>Incident review · ${text(data.incidentId || "unknown incident")}</strong><span>${state ? label(state) : "review ready"}</span></div><small>${text(data.branch)} · ${text(data.commit)}</small></header>${data.summary ? `<p><strong>Summary:</strong> ${text(data.summary)}</p>` : ""}${data.rootCause ? `<p><strong>Root cause:</strong> ${text(data.rootCause)}</p>` : ""}${data.fix ? `<p><strong>Fix:</strong> ${text(data.fix)}</p>` : ""}${data.tests ? `<div><strong>Verification</strong><pre>${text(String(data.tests).replaceAll("\\\\n", "\\n"))}</pre></div>` : ""}${data.diffStat ? `<p><strong>Diff:</strong> ${text(data.diffStat)}</p>` : ""}${review && review.ahead !== undefined ? `<p class="hint">${text(review.ahead)} commit(s) ahead · ${text(review.head || "no branch commit")}</p>` : ""}${review?.log || review?.diff ? `<details><summary>Review branch changes</summary>${review.log ? `<pre>${text(review.log)}</pre>` : ""}${review.diff ? `<pre>${text(review.diff)}</pre>` : `<p class="hint">No branch changes to review.</p>`}</details>` : ""}${state === "awaiting_approval" ? `<div class="actions"><button class="primary" data-approved="true" ${this.#busy ? "disabled" : ""}>${this.#busy ? "Working…" : "Approve rollout"}</button><button data-approved="false" ${this.#busy ? "disabled" : ""}>Decline</button></div>` : state ? `<p class="hint">Rollout: ${label(state)}${incident.deploy.note ? ` · ${text(incident.deploy.note)}` : ""}</p>` : ""}${this.#error ? `<p class="error" role="alert">${text(this.#error)}</p>` : ""}</section>`;
  }
}

if (!customElements.get("fleet-proactive-review")) customElements.define("fleet-proactive-review", FleetProactiveReview);
export const transcriptRenderers = { "fleet.proactive.incident-review": "fleet-proactive-review" };
