import fleetTokens from "./fleet-tokens.js";
const escapeHtml = (value) => String(value ?? "").replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]);
const COLUMNS = ["backlog", "in-progress", "review", "done"];
class FleetKanbanBoard extends HTMLElement {
  static observedAttributes = ["device-id"];
  #board;
  #error = "";
  #busy = false;
  #newTitle = "";
  constructor() {
    super(); this.attachShadow({ mode: "open" });
    this.shadowRoot.addEventListener("click", (event) => {
      const action = event.target.closest("button")?.dataset.action;
      if (action === "refresh") void this.#refresh();
      if (action === "add") void this.#add();
      const move = event.target.closest("button[data-move]");
      if (move) void this.#move(move.dataset.task, move.dataset.move);
      const remove = event.target.closest("button[data-remove]");
      if (remove) void this.#remove(remove.dataset.remove);
    });
  }
  connectedCallback() { void this.#refresh(); }
  attributeChangedCallback() { if (this.isConnected) void this.#refresh(); }
  async #request(path, options) {
    const device = this.getAttribute("device-id");
    if (!device) throw new Error("Select a device to inspect its Kanban board.");
    const response = await fetch(`/api/devices/${encodeURIComponent(device)}/v1/kanban/${path}`, {
      credentials: "same-origin",
      ...(path.startsWith("board") ? {} : { headers: { "content-type": "application/json" } }),
      ...options,
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error?.message ?? result.error ?? `Request failed (${response.status})`);
    return result;
  }
  async #refresh() {
    try { this.#board = await this.#request("board"); this.#error = ""; }
    catch (error) { this.#error = String(error.message ?? error); }
    this.#render();
  }
  async #add() {
    const input = this.shadowRoot.querySelector('[name="title"]');
    if (this.#busy || !input?.value.trim()) return;
    this.#busy = true;
    try {
      await this.#request("tasks", { method: "POST", body: JSON.stringify({ title: input.value }) });
      input.value = ""; this.#error = ""; this.#board = await this.#request("board");
    } catch (error) { this.#error = String(error.message ?? error); }
    finally { this.#busy = false; this.#render(); }
  }
  async #move(task, direction) {
    if (this.#busy) return;
    const index = COLUMNS.indexOf(direction);
    this.#busy = true;
    try {
      await this.#request(`tasks/${encodeURIComponent(task)}/move`, { method: "POST", body: JSON.stringify({ column: direction }) });
      this.#error = ""; this.#board = await this.#request("board");
    } catch (error) { this.#error = String(error.message ?? error); }
    finally { this.#busy = false; this.#render(); }
  }
  async #remove(task) {
    if (this.#busy || !confirm("Remove this Kanban task?")) return;
    this.#busy = true;
    try {
      await this.#request(`tasks/${encodeURIComponent(task)}`, { method: "DELETE" });
      this.#error = ""; this.#board = await this.#request("board");
    } catch (error) { this.#error = String(error.message ?? error); }
    finally { this.#busy = false; this.#render(); }
  }
  #render() {
    const tasks = this.#board?.tasks;
    this.shadowRoot.innerHTML = `<style>
${fleetTokens}
      :host{display:block;font:inherit;min-width:0}*{box-sizing:border-box}section{display:grid;gap:.8rem;padding:1rem;border:1px solid var(--line);border-radius:var(--radius-lg);background:var(--surface);box-shadow:var(--shadow-1)}h2,p{margin:0}h2{color:var(--foreground)}form{display:grid;grid-template-columns:1fr auto;gap:.5rem}.board{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:.8rem}.column{display:grid;gap:.5rem;align-content:start;padding:.6rem;border:1px solid var(--line);border-radius:var(--radius)}.column h3{margin:0;font-size:.9em;color:var(--muted-foreground)}.task{display:grid;gap:.3rem;padding:.5rem;border:1px solid var(--line);border-radius:var(--radius);background:var(--background)}.task strong{font-size:.95em}.task .actions{display:flex;flex-wrap:wrap;gap:.3rem}button{cursor:pointer}.hint{font-size:.9em;color:var(--muted-foreground)}.error{color:var(--danger)}
    </style><section class="fleet-pack" aria-label="Kanban board"><h2>Kanban</h2>
      ${this.#error ? `<p class="error" role="alert">${escapeHtml(this.#error)}</p>` : ""}
      <p class="hint">Shared device-wide board. Agents with the Kanban extension read and update the same tasks.</p>
      <form @submit.prevent><label class="hint" for="kanban-title">New task</label><input id="kanban-title" name="title" placeholder="Task title" value="${escapeHtml(this.#newTitle)}"><button type="button" data-action="add">Add task</button></form>
      <div class="board" role="list">
        ${COLUMNS.map((name) => `<div class="column" role="listitem" aria-label="${name}"><h3>${name}</h3>
          ${(tasks?.[name] ?? []).map((task) => `<div class="task"><strong>${escapeHtml(task.title)}</strong>${task.notes ? `<p class="hint">${escapeHtml(task.notes)}</p>` : ""}<div class="actions">
            ${COLUMNS.filter((column) => column !== name).map((column) => `<button type="button" data-move="${escapeHtml(task.id)}" data-task="${escapeHtml(task.id)}">→ ${column}</button>`).join("")}
            <button type="button" data-remove="${escapeHtml(task.id)}">Remove</button>
          </div></div>`).join("")}
        </div>`).join("")}
      </div>
      <button type="button" data-action="refresh">Refresh board</button>
    </section>`;
  }
}
if (!customElements.get("fleet-kanban-board")) customElements.define("fleet-kanban-board", FleetKanbanBoard);
