import fleetTokens from "./fleet-tokens.js";

const escapeHtml = (value) => String(value ?? "").replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]);

/** Read-only Cloudflare Artifacts status panel: connection, recent repos and tokens, last job. */
class FleetCloudflareArtifactsStatus extends HTMLElement {
  static observedAttributes = ["device-id"];
  #board;
  #error = "";

  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this.shadowRoot.addEventListener("click", (event) => {
      if (event.target.closest("button")?.dataset.action === "refresh") void this.#refresh();
    });
  }

  connectedCallback() { void this.#refresh(); }
  attributeChangedCallback() { if (this.isConnected) void this.#refresh(); }

  async #request() {
    const device = this.getAttribute("device-id");
    if (!device) throw new Error("Select a device to inspect its Cloudflare Artifacts status.");
    const response = await fetch(`/api/devices/${encodeURIComponent(device)}/v1/cloudflare-artifacts/board`, { credentials: "same-origin" });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error?.message ?? result.error ?? `Request failed (${response.status})`);
    return result;
  }

  async #refresh() {
    try { this.#board = await this.#request(); this.#error = ""; }
    catch (error) { this.#error = String(error.message ?? error); }
    this.#render();
  }

  #render() {
    const board = this.#board;
    const connected = board?.connected;
    this.shadowRoot.innerHTML = `<style>
${fleetTokens}
      :host{display:block;font:inherit;min-width:0}*{box-sizing:border-box}section{display:grid;gap:.8rem;padding:1rem;border:1px solid var(--line);border-radius:var(--radius-lg);background:var(--surface);box-shadow:var(--shadow-1)}h2,h3,p{margin:0}h2{color:var(--foreground)}.grid{display:grid;grid-template-columns:1fr 1fr;gap:.8rem}.card{display:grid;gap:.4rem;padding:.6rem;border:1px solid var(--line);border-radius:var(--radius);background:var(--background)}.hint{font-size:.9em;color:var(--muted-foreground)}.error{color:var(--danger)}.row{display:flex;justify-content:space-between;gap:.5rem}.pill{font-size:.85em;padding:.1rem .5rem;border:1px solid var(--line);border-radius:999px}
    </style><section class="fleet-pack" aria-label="Cloudflare Artifacts status"><h2>Cloudflare Artifacts</h2>
      ${this.#error ? `<p class="error" role="alert">${escapeHtml(this.#error)}</p>` : ""}
      <button type="button" data-action="refresh">Refresh</button>
      <div class="card">
        <div class="row"><strong>Connection</strong><span class="pill">${connected?.configured ? "configured" : "not configured"}</span></div>
        <p class="hint">${connected?.configured ? `account ${escapeHtml(connected.account_id ?? "?")} · namespace ${escapeHtml(connected.namespace ?? "default")}` : "Run cfart_connect in a session with this extension."}</p>
      </div>
      <div class="grid">
        <div class="card"><h3>Recent repos</h3>${board?.repos?.length ? board.repos.map((repo) => `<p class="hint">${escapeHtml(repo.namespace)}/${escapeHtml(repo.name)}${repo.read_only ? " (read-only)" : ""}</p>`).join("") : "<p class=\"hint\">No repos recorded.</p>"}</div>
        <div class="card"><h3>Recent tokens</h3>${board?.tokens?.length ? board.tokens.map((token) => `<p class="hint">${escapeHtml(token.repo)} · ${escapeHtml(token.scope)}${token.expires_at ? ` · expires ${escapeHtml(token.expires_at)}` : ""}</p>`).join("") : "<p class=\"hint\">No tokens minted.</p>"}</div>
      </div>
      <div class="card"><h3>Last job</h3><p class="hint">${board?.lastJob ? `${escapeHtml(board.lastJob.kind)} — ${escapeHtml(board.lastJob.status)} — ${escapeHtml(board.lastJob.detail ?? "")}` : "No durable job has run yet."}</p></div>
      <p class="hint">Snapshot is written by the pack backend; plaintext tokens are never stored here.</p>
    </section>`;
  }
}

customElements?.define?.("fleet-cloudflare-artifacts-status", FleetCloudflareArtifactsStatus);
export default FleetCloudflareArtifactsStatus;
