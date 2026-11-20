const escapeHtml = (value) => String(value ?? "").replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]);
class FleetBrowserStatus extends HTMLElement {
  static observedAttributes = ["device-id"];
  #status;
  #error = "";
  #busy = false;
  constructor() {
    super(); this.attachShadow({ mode: "open" });
    this.shadowRoot.addEventListener("submit", (event) => { event.preventDefault(); void this.#pair(event.target); });
    this.shadowRoot.addEventListener("click", (event) => {
      const action = event.target.closest("button")?.dataset.action;
      if (action === "refresh") void this.#refresh();
      if (action === "managed") void this.#managed();
    });
  }
  connectedCallback() { void this.#refresh(); }
  attributeChangedCallback() { if (this.isConnected) void this.#refresh(); }
  async #request(path, body) {
    const device = this.getAttribute("device-id");
    if (!device) throw new Error("Select a device to inspect its browser connection.");
    const response = await fetch(`/api/devices/${encodeURIComponent(device)}/v1/browser/${path}`, {
      credentials: "same-origin", ...(body ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {}),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error?.message ?? result.error ?? `Request failed (${response.status})`);
    return result;
  }
  async #refresh() {
    try { this.#status = await this.#request("status"); this.#error = ""; }
    catch (error) { this.#error = String(error.message ?? error); }
    this.#render();
  }
  async #pair(form) {
    if (this.#busy) return;
    const values = new FormData(form);
    this.#busy = true;
    try {
      await this.#request("pair", { endpoint: values.get("endpoint"), token: values.get("token"), consent: values.get("consent") === "on" });
      form.reset(); this.#error = ""; this.#status = await this.#request("status");
    } catch (error) { this.#error = String(error.message ?? error); }
    finally { this.#busy = false; this.#render(); }
  }
  async #managed() {
    if (this.#busy || !this.shadowRoot.querySelector('[name="managed-consent"]')?.checked) return;
    this.#busy = true;
    try { await this.#request("managed", { consent: true }); this.#status = await this.#request("status"); this.#error = ""; }
    catch (error) { this.#error = String(error.message ?? error); }
    finally { this.#busy = false; this.#render(); }
  }
  #render() {
    const status = this.#status;
    this.shadowRoot.innerHTML = `<style>
      :host{display:block;color:inherit;font:inherit;min-width:0}*{box-sizing:border-box}section,form{display:grid;gap:.8rem}section{padding:1rem;border:1px solid var(--border,#777);border-radius:.5rem}h2,p{margin:0}label{display:grid;gap:.3rem}input,button{font:inherit;color:inherit;background:var(--surface,transparent);border:1px solid var(--border,#777);padding:.5rem;border-radius:.3rem;max-width:100%}button{cursor:pointer;justify-self:start}input[type=checkbox]{margin-right:.4rem}.check{display:block}.hint{font-size:.9em;opacity:.8;overflow-wrap:anywhere}.error{color:var(--danger,#d44)}
    </style><section aria-label="Browser connection"><h2>Browser</h2>
      ${this.#error ? `<p class="error" role="alert">${escapeHtml(this.#error)}</p>` : ""}
      <p>${escapeHtml(status?.mode ?? "Unknown")} · ${escapeHtml(status?.connections ?? 0)} active connection(s)${status?.draining ? " · draining" : ""}</p>
      ${status?.endpoint ? `<p class="hint">${escapeHtml(status.endpoint)}</p>` : ""}
      <button type="button" data-action="refresh">Refresh status</button>
      <p class="hint">${escapeHtml(status?.pairingInstructions ?? "Managed mode launches a private, isolated Chromium profile. It never silently attaches your personal browser.")}</p>
      <form><label>Companion origin<input name="endpoint" type="url" placeholder="http://127.0.0.1:9223" required autocomplete="off"></label>
      <label>Private bridge token<input name="token" type="password" required pattern="[a-f0-9]{64}" autocomplete="off" spellcheck="false"></label>
      <label class="check"><input name="consent" type="checkbox" required>I authorize full control of this companion's explicitly selected browser profile.</label>
      <button ${this.#busy || status?.draining ? "disabled" : ""}>Pair companion</button></form>
      <label class="check"><input name="managed-consent" type="checkbox">Disconnect companion and switch to isolated managed profiles.</label>
      <button type="button" data-action="managed" ${this.#busy || status?.draining ? "disabled" : ""}>Use managed browser</button>
      <p class="hint">${escapeHtml(status?.replay ?? "Clicks, typing, downloads and navigation may have external effects; uncertain interrupted actions must not be blindly repeated.")}</p>
    </section>`;
  }
}
if (!customElements.get("fleet-browser-status")) customElements.define("fleet-browser-status", FleetBrowserStatus);
