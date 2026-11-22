import { AgentDoc, defineDoc, type ConversationId, type Tx } from "@earendil-works/pi-durable";

/** Separate from a tool allowlist: newly installed writer tools must stay excluded too. */
export const AgentPolicy = defineDoc<{ readOnly?: boolean }>({
  kind: "fleet.agent-policy", version: 1, scope: "conversation", history: "rewindable", fork: "asOf", initial: () => ({}),
  checkpointWhen: () => false,
});
const LEGACY_WRITERS = ["bash", "write", "edit", "update_state", "run_durable_job", "subagent", "start_session"];

/** Preserve exact allowlists while extending read-only exclusions across catalog changes. */
export async function reconcileAgentTools(tx: Tx, id: ConversationId, writers: ReadonlySet<string>, requested?: boolean) {
  const state = await tx.doc(AgentDoc, id);
  const policy = await tx.doc(AgentPolicy, id);
  if (requested !== undefined) policy.readOnly = requested;
  else if (policy.readOnly === undefined && state.tools) {
    const tools = state.tools;
    if (Array.isArray(tools) ? LEGACY_WRITERS.every((name) => !tools.includes(name)) : LEGACY_WRITERS.every((name) => tools.remove.includes(name))) policy.readOnly = true;
  }
  if (!policy.readOnly) return;
  if (Array.isArray(state.tools)) state.tools = state.tools.filter((name) => !writers.has(name));
  else state.tools = { remove: [...new Set([...(state.tools?.remove ?? []), ...writers])] };
}
