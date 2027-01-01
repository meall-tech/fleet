// Dock layout bridge: panel registry + API access so buttons, hotkeys and the
// settings toggle can open/close dock panels without knowing about dockview.
import { ref, shallowRef, type Component } from "vue";
import type { DockviewApi } from "dockview-core";
import {
  Activity,
  Braces,
  FolderOpen,
  MessagesSquare,
  Puzzle,
  Wrench,
} from "@lucide/vue";

/** Live dockview API once the dock shell mounted; undefined in classic layout. */
export const dockApi = shallowRef<DockviewApi>();
/** True once the dock shell is ready (layout restored) and dock panels can open. */
export const dockReady = ref(false);
/** Registry of open panel ids, so rail buttons can show an active state. */
export const openPanels = ref(new Set<string>());
/** Whether the dock layout is currently active (kept in sync by the store; kept
 * here so lightweight consumers like JobCard never import the app store). */
let dockActive = false;
export function setDockActive(active: boolean) {
  dockActive = active;
}
export function isDockActive() {
  return dockActive;
}

export interface DockPanelDef {
  id: string;
  title: string;
  icon: Component;
}

/** Built-in panels. Pack panels are dynamic (pack:<packId>:<componentId>). */
export const basePanels: DockPanelDef[] = [
  { id: "chat", title: "Conversation", icon: MessagesSquare },
  { id: "session", title: "Session", icon: FolderOpen },
  { id: "state", title: "State", icon: Braces },
  { id: "tasks", title: "Tasks", icon: Activity },
  { id: "tools", title: "Tools", icon: Wrench },
  { id: "extensions", title: "Extend", icon: Puzzle },
];

export function panelTitle(id: string): string {
  if (id.startsWith("panel:")) return panelTitle(decodeURIComponent(id.split(":")[1]));
  if (id.startsWith("device:")) return "Device";
  if (id.startsWith("chat:")) return "Conversation";
  if (id.startsWith("job:")) return "Run details";
  if (id.startsWith("pack:")) {
    const [, , componentId] = id.split(":");
    return componentId;
  }
  return basePanels.find((p) => p.id === id)?.title ?? id;
}

/** Dockview component key for a panel id: pack panels share the 'pack' host. */
export function panelComponent(id: string): string {
  if (id.startsWith("panel:")) return panelComponent(decodeURIComponent(id.split(":")[1]));
  if (id.startsWith("device:")) return "device";
  if (id.startsWith("pack:")) return "pack";
  if (id.startsWith("job:")) return "jobrun";
  if (id.startsWith("chat:")) return "chat";
  return id;
}

export function panelParams(id: string): Record<string, string> | undefined {
  if (id.startsWith("device:")) return { deviceId: decodeURIComponent(id.slice(7)) };
  if (id.startsWith("panel:")) {
    const [, kind, context] = id.split(":");
    const [deviceId, sessionId, agentId] = context.split("/").map(decodeURIComponent);
    const panelId = decodeURIComponent(kind);
    return { ...panelParams(panelId), panelId, deviceId, sessionId, agentId };
  }
  if (id.startsWith("pack:")) {
    const [, packId, componentId] = id.split(":");
    return { packId, componentId };
  }
  if (id.startsWith("job:")) {
    const parts = id.slice("job:".length).split("/");
    if (parts.length === 4) {
      const [deviceId, sessionId, agentId, runId] = parts;
      return { deviceId, sessionId, agentId, runId };
    }
    return { runId: parts[0] };
  }
  if (id.startsWith("chat:")) {
    // chat:<deviceId>/<sessionId>/<agentId>
    const [deviceId, sessionId, agentId] = id.slice("chat:".length).split("/");
    return deviceId ? { deviceId, sessionId, agentId } : undefined;
  }
  return undefined;
}

/** Panel id (and title) for one conversation. */
export function chatPanelId(t: { deviceId: string; sessionId: string; agentId: number }) {
  return `chat:${t.deviceId}/${t.sessionId}/${t.agentId}`;
}

/** Include the originating conversation: run ids are not globally unique. */
export function jobPanelId(t: { deviceId: string; sessionId: string; agentId: number }, runId: number) {
  return `job:${t.deviceId}/${t.sessionId}/${t.agentId}/${runId}`;
}

export function contextPanelId(kind: string, t: { deviceId: string; sessionId: string; agentId: number }) {
  return `panel:${encodeURIComponent(kind)}:${[t.deviceId, t.sessionId, String(t.agentId)].map(encodeURIComponent).join("/")}`;
}

/** An inspector is pinned to its opener, never an ambient global selection. */
export function openConversationPanel(kind: string, target: { deviceId: string; sessionId: string; agentId: number }, title?: string) {
  openDockPanel(contextPanelId(kind, target), title);
}

export function openDockPanel(id: string, title?: string) {
  const api = dockApi.value;
  if (!api || id === "network") return; // the network tree is a locked sidebar, not a panel
  const existing = api.getPanel(id);
  if (existing) {
    existing.api.setActive();
    return;
  }
  const params = panelParams(id);
  const target = params?.deviceId && params.sessionId
    ? { deviceId: params.deviceId, sessionId: params.sessionId, agentId: Number(params.agentId) }
    : undefined;
  const ownChat = target ? api.getPanel(chatPanelId(target)) : undefined;
  const chatGroup = ownChat ?? api.panels.find((p) => panelComponent(p.id) === "chat")
    ?? api.panels.find((p) => panelComponent(p.id) === "device");
  const inspector = target ? api.panels.find((p) => {
    const other = p.params;
    return p.id !== id && !["chat", "device"].includes(panelComponent(p.id)) && other?.deviceId === target.deviceId &&
      other?.sessionId === target.sessionId && Number(other?.agentId) === target.agentId;
  }) : undefined;
  const inspectorGroup = inspector ?? api.panels.find(p => !["chat", "device"].includes(panelComponent(p.id)));
  const within = ["chat", "device"].includes(panelComponent(id)) && chatGroup
    ? { position: { referencePanel: chatGroup.id, direction: "within" as const } }
    : inspectorGroup
      ? { position: { referencePanel: inspectorGroup.id, direction: "within" as const } }
      : chatGroup
        ? { position: { referencePanel: chatGroup.id, direction: "right" as const } }
        : {};
  api.addPanel({
    id,
    component: panelComponent(id),
    ...(id.startsWith("chat:") ? { renderer: "always" as const } : {}),
    title: `${params?.deviceId ? `${params.deviceId} / ` : ""}${title ?? panelTitle(id)}`,
    params: params ? { ...params, ...(title ? { label: title } : {}) } : undefined,
    ...within,
  });
}

export function toggleDockPanel(id: string) {
  const api = dockApi.value;
  if (!api || id === "network") return;
  const existing = api.getPanel(id);
  if (existing) existing.api.close();
  else openDockPanel(id);
}

/** Open a panel only when the dock layout is active; false leaves the caller
 * to its classic-layout fallback (e.g. the job details overlay). */
export function openDockPanelWhenActive(id: string, title?: string): boolean {
  if (!dockActive) return false;
  openDockPanel(id, title);
  return true;
}
