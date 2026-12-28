class FleetSwarmBoard extends HTMLElement {
  static observedAttributes = ["device-id", "session-id", "agent-id"];
  #controller;
  #timer;
  #output;
  constructor() {
    super();
    const root = this.attachShadow({ mode: "open" });
    const style = document.createElement("style");
    style.textContent = `
      :host{display:block;min-width:0;max-width:100%;color:inherit;font:inherit;line-height:1.5}
      *,*::before,*::after{box-sizing:border-box}
      section{display:grid;gap:10px;min-width:0;padding:14px;border:1px solid var(--line);border-radius:12px;background:var(--surface)}
      header{display:flex;align-items:baseline;justify-content:space-between;flex-wrap:wrap;gap:8px}
      h2{margin:0;font-family:var(--font-title,inherit);font-size:1rem;font-weight:650;line-height:1.3;overflow-wrap:anywhere}
      .muted{margin:0;color:var(--secondary);font-size:.8rem}
      .status{font-size:.8rem;color:var(--muted,var(--secondary))}
      ul{margin:0;padding:0;list-style:none;display:grid;gap:6px}
      li{display:flex;align-items:center;gap:8px;font-size:.875rem;min-width:0}
      .dot{flex:none;width:8px;height:8px;border-radius:50%;background:var(--line)}
      .dot.running{background:var(--accent);opacity:.55}
      .dot.done{background:var(--accent)}
      .dot.lost{background:var(--secondary)}
      .label{overflow-wrap:anywhere;min-width:0}
      .lens{color:var(--secondary);font-size:.75rem;flex:none}
      .takeaways{display:grid;gap:4px;font-size:.875rem}
      .degraded,.error{font-size:.8rem;overflow-wrap:anywhere}
      .error{color:inherit}
      a{color:var(--accent);overflow-wrap:anywhere}
      button{font:inherit;font-weight:500;color:inherit;background:transparent;border:1px solid var(--line);border-radius:7px;padding:6px 10px;cursor:pointer;justify-self:start}
      button:hover{border-color:var(--accent)}
      button:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
      @media(max-width:480px){section{padding:10px}}
    `;
    const card = document.createElement("section");
    const header = document.createElement("header");
    const title = document.createElement("h2");
    title.textContent = "Swarm board";
    const status = document.createElement("span");
    status.className = "status";
    header.append(title, status);
    this.#output = document.createElement("div");
    this.#output.style.display = "grid";
    this.#output.style.gap = "10px";
    const refresh = document.createElement("button");
    refresh.type = "button";
    refresh.textContent = "Refresh";
    refresh.addEventListener("click", () => this.#connect());
    card.append(header, this.#output, refresh);
    root.append(style, card);
  }
  connectedCallback() { this.#connect(); }
  attributeChangedCallback() { if (this.isConnected) this.#connect(); }
  disconnectedCallback() { this.#controller?.abort(); clearTimeout(this.#timer); }
  #connect() {
    this.#controller?.abort();
    clearTimeout(this.#timer);
    const ids = ["device-id", "session-id", "agent-id"].map(name => this.getAttribute(name));
    if (ids.some(id => !id)) {
      this.#render({ none: true });
      return;
    }
    const [device, session, agent] = ids.map(encodeURIComponent);
    const controller = new AbortController();
    this.#controller = controller;
    const fetchOnce = async () => {
      try {
        const response = await fetch(`/api/devices/${device}/v1/sessions/${session}/agents/${agent}/docs/fleet-swarm.board`, {
          credentials: "same-origin", signal: controller.signal
        });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error?.message ?? `HTTP ${response.status}`);
        if (result.kind !== "fleet-swarm.board" || !Object.hasOwn(result, "value")) throw new Error("Invalid board response");
        if (!controller.signal.aborted) this.#render(result.value);
      } catch (error) {
        if (!controller.signal.aborted) this.#render({ error: `Cannot load board: ${error.message ?? error}` });
      } finally {
        if (this.isConnected && !controller.signal.aborted) this.#timer = setTimeout(fetchOnce, 3000);
      }
    };
    void fetchOnce();
  }
  #render(state) {
    const out = this.#output;
    out.replaceChildren();
    const status = this.shadowRoot.querySelector(".status");
    status.textContent = state.none ? "" : (state.error ? "Error" : (state.status ?? "Idle"));
    if (state.none) {
      const p = document.createElement("p");
      p.className = "muted";
      p.textContent = "Select an agent to see its swarm status.";
      out.append(p);
      return;
    }
    if (state.error) {
      const p = document.createElement("p");
      p.className = "muted";
      p.textContent = state.error;
      out.append(p);
      return;
    }
    if (!state.ready) {
      const p = document.createElement("p");
      p.className = "muted";
      p.textContent = "No swarm has run in this session yet. Run the swarm job to begin.";
      out.append(p);
      return;
    }
    if (state.problem) {
      const p = document.createElement("p");
      p.className = "muted";
      p.textContent = state.problem;
      out.append(p);
    }
    if (state.degraded) {
      const p = document.createElement("p");
      p.className = "degraded";
      p.textContent = `Degraded: only ${state.answered}/${state.count} researchers answered; missing lenses are coverage gaps.`;
      out.append(p);
    }
    if (state.error) {
      const p = document.createElement("p");
      p.className = "error";
      p.textContent = state.error;
      out.append(p);
    }
    const list = document.createElement("ul");
    for (const r of state.researchers ?? []) {
      const li = document.createElement("li");
      const dot = document.createElement("span");
      dot.className = `dot ${r.status}`;
      const label = document.createElement("span");
      label.className = "label";
      label.textContent = r.focus;
      const lens = document.createElement("span");
      lens.className = "lens";
      lens.textContent = r.lens;
      li.append(dot, label, lens);
      list.append(li);
    }
    if (list.children.length) out.append(list);
    if (state.headline) {
      const h = document.createElement("h2");
      h.style.fontSize = ".95rem";
      h.textContent = state.headline;
      out.append(h);
    }
    if (state.takeaways?.length) {
      const div = document.createElement("div");
      div.className = "takeaways";
      for (const t of state.takeaways) {
        const li = document.createElement("li");
        li.textContent = t;
        div.append(li);
      }
      out.append(div);
    }
    if (state.dissent?.length) {
      const p = document.createElement("p");
      p.className = "muted";
      p.textContent = `Preserved dissent: ${state.dissent.length} contrary finding(s) — see the report.`;
      out.append(p);
    }
    if (state.artifactUri) {
      const a = document.createElement("a");
      a.href = "#";
      a.textContent = "Open swarm report";
      a.addEventListener("click", event => { event.preventDefault(); window.open(state.artifactUri, "_blank", "noopener,noreferrer"); });
      out.append(a);
    }
  }
}
if (!customElements.get("fleet-swarm-board")) customElements.define("fleet-swarm-board", FleetSwarmBoard);
export const panels = { "swarm-board": "fleet-swarm-board" };
