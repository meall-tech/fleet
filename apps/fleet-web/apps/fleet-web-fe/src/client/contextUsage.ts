import { computed, type ComputedRef } from "vue";
import { compactionThresholds, type CompactionSettings } from "@sdk/api";
import type { WireAssistantMessage, WireEntry } from "@sdk/api";

/** Context tokens in use, derived from one conversation's agent state. */
export function createUsage(agentState: ComputedRef<{ entries: WireEntry[] }>) {
  return computed(() => {
    const entries = agentState.value.entries;
    for (let i = entries.length - 1; i >= 0; i--) {
      if (entries[i].kind !== "pi.assistant") continue;
      const reply = entries[i].model?.find((m) => m.role === "assistant") as
        | WireAssistantMessage
        | undefined;
      const u = reply?.usage;
      if (u) return u.totalTokens || u.input + u.output + u.cacheRead + u.cacheWrite;
    }
    return 0;
  });
}

/** The compact composer meter ends at the reserve boundary, not the model limit. */
export function contextProgress(used: number, window: number, settings: CompactionSettings) {
  const marks = compactionThresholds(window, settings);
  const available = window > 0 && marks.wait > 0;
  const next = settings.enabled ? (marks.auto || marks.wait) : marks.wait;
  return {
    available,
    fill: available ? Math.min(100, Math.max(0, used / marks.wait * 100)) : 0,
    percent: available ? Math.max(0, Math.round(used / next * 100)) : 0,
    auto: available && settings.enabled && marks.auto !== undefined ? Math.min(100, marks.auto / marks.wait * 100) : undefined,
    wait: marks.wait,
    next,
  };
}
