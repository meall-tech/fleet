import type { SerializedDockview } from "dockview-core";
import type { AgentTarget } from "./composables";
import { contextPanelId, panelComponent, panelParams, jobPanelId } from "./dock";

/** Old layouts had singleton inspectors without an owner. Bind them once to
 * the saved selection; subsequent focus changes must never retarget them. */
export function migrateDockLayout(layout: SerializedDockview, selected?: AgentTarget): SerializedDockview {
  const fallback = selected ?? Object.values(layout.panels).map(p => p.params).find(p => p?.deviceId && p?.sessionId);
  if (!fallback) return layout;
  const target = { deviceId: fallback.deviceId, sessionId: fallback.sessionId, agentId: Number(fallback.agentId) };
  const renamed = new Map<string, string>();
  const panels: SerializedDockview["panels"] = {};
  for (const [id, panel] of Object.entries(layout.panels)) {
    const kind = panelComponent(id);
    const legacy = !id.startsWith("panel:") && ["session", "state", "tasks", "tools", "extensions", "pack"].includes(kind);
    const legacyJob = id.startsWith("job:") && !panel.params?.deviceId;
    const next = legacy ? contextPanelId(id, target) : legacyJob ? jobPanelId(target, Number(panelParams(id)?.runId)) : id;
    renamed.set(id, next);
    panels[next] = { ...panel, id: next, params: legacy || legacyJob ? { ...panelParams(next), label: panel.title } : panel.params };
  }
  const grid = JSON.parse(JSON.stringify(layout.grid), (key, value) => {
    if (key === "views" && Array.isArray(value)) return value.map(id => renamed.get(id) ?? id);
    if (key === "activeView" && typeof value === "string") return renamed.get(value) ?? value;
    return value;
  });
  return { ...layout, panels, grid };
}
