import { computed } from "vue";
import type { WireAssistantMessage } from "@sdk/api";
import { agentState } from "./store";
export const used = computed(() => {
  const entries = agentState.value.entries;
  for (let i = entries.length - 1; i >= 0; i--) {
    if (entries[i].kind !== "pi.assistant") continue;
    const reply = entries[i].model?.find((m) => m.role === "assistant") as WireAssistantMessage | undefined;
    const u = reply?.usage;
    if (u) return u.totalTokens || u.input + u.output + u.cacheRead + u.cacheWrite;
  }
  return 0;
});
