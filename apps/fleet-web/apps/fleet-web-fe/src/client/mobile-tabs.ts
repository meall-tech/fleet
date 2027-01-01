// A flat mobile conversation list, independent from the desktop dock layout.
import { ref } from "vue";
import type { AgentTarget } from "./composables";
import { hub } from "./hub";
import { chatPanelId } from "./dock";
export const mobileTabs = ref<AgentTarget[]>([]);
let loaded = false;
let loading: Promise<void> | undefined;
let timer: ReturnType<typeof setTimeout>;
function save() {
  if (!loaded) return;
  clearTimeout(timer);
  timer = setTimeout(() => { void hub.uiSet("mobile.conversations", mobileTabs.value).catch(() => {}); }, 300);
}
export function rememberMobileConversation(target: AgentTarget) {
  if (!mobileTabs.value.some(t => chatPanelId(t) === chatPanelId(target))) {
    mobileTabs.value = [...mobileTabs.value, { ...target }];
    save();
  }
}
export function closeMobileConversation(target: AgentTarget) {
  mobileTabs.value = mobileTabs.value.filter(t => chatPanelId(t) !== chatPanelId(target));
  save();
}
export function loadMobileConversations(): Promise<void> {
  return loading ??= (async () => {
    try {
      const saved = await hub.uiGet<unknown>("mobile.conversations");
      if (Array.isArray(saved)) {
        const current = mobileTabs.value;
        mobileTabs.value = [];
        for (const t of [...saved, ...current]) {
          if (t && typeof t.deviceId === "string" && t.deviceId.length > 0 && typeof t.sessionId === "string" && t.sessionId.length > 0 && Number.isSafeInteger(t.agentId) && t.agentId > 0)
            rememberMobileConversation(t);
        }
      }
    } catch { /* The active conversation is still usable if persistence is unavailable. */ }
    finally { loaded = true; save(); }
  })();
}
