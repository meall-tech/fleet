/** Only the newest conversational turn can represent a completed reply. */
export function completedReplyId<T extends { id: string | number; model?: readonly { role: string; stopReason?: string; content?: unknown }[] }>(entries: readonly T[], busy: boolean): T["id"] | undefined {
  if (busy) return undefined;
  for (let i = entries.length - 1; i >= 0; i--) {
    const entry = entries[i];
    if (!entry.model?.some(m => m.role === "assistant" || m.role === "user")) continue;
    return entry.model.some(m => m.role === "assistant" && m.stopReason === "stop" &&
      Array.isArray(m.content) && m.content.some(b => b.type === "text" && b.text.trim())) ? entry.id : undefined;
  }
  return undefined;
}
