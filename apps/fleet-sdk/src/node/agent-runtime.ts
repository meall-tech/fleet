import type { Context } from "@earendil-works/chord/context";
import { defineDoc, defineDocFamily, configure, type AgentChange, type ConversationId, type ConversationRecord, type ModelRef, type SubmissionId, type TaskId, type TaskRuntime } from "@earendil-works/pi-durable";

/** Launch-only name; operator renames take precedence. */
export const SubagentTitle = defineDoc<{ title?: string }>({
  kind: "fleet.sdk.subagent-title", version: 1, scope: "conversation", history: "latest", fork: "initial",
  initial: () => ({}), checkpointWhen: () => false,
});

/** Trim titles and limit them to 120 Unicode code points; reject terminal controls. */
export function validateSubagentTitle(title?: string): string | undefined {
  if (title === undefined) return undefined;
  if (typeof title !== "string" || /[\p{Cc}\p{Cf}\p{Cs}]/u.test(title)) throw new TypeError("Invalid subagent title: control characters");
  const value = title.trim();
  if (!value || [...value].length > 120) throw new TypeError("Subagent title must contain 1–120 Unicode code points");
  return value;
}

export interface SubagentOptions {
  /** Stable and unique within this parent task. */
  key: string;
  prompt: string;
  title?: string;
  agent?: {
    cwd?: string;
    model?: ModelRef;
    thinkingLevel?: AgentChange["thinkingLevel"];
    instructions?: string;
    maxTurns?: AgentChange["maxTurns"];
  };
  /** Defaults to false; child cannot delegate to the `subagent` tool unless explicitly enabled. */
  allowDelegation?: boolean;
}

export interface SubagentHandle {
  readonly key: string;
  readonly ownerTaskId: TaskId;
  readonly conversationId: ConversationId;
  readonly submissionId: SubmissionId;
  readonly requestId: string;
  readonly prompt: string;
}

export interface SubagentResult extends SubagentHandle {
  readonly status: "done" | "unanswered";
  /** Actual assistant text when the input received an answer; absent otherwise. */
  readonly text?: string;
  readonly reason?: string;
}

type Receipt = {
  requestId?: string;
  conversationId?: number;
  submissionId?: number;
  signature?: string;
  prompt?: string;
};

const SubagentReceipts = defineDocFamily<Receipt, null>({
  kind: "fleet.sdk.subagent-receipt",
  version: 1,
  scope: "task",
  family: true,
  initial: () => ({}), checkpointWhen: () => false,
});

function normalized(options: SubagentOptions): string {
  const agent = options.agent;
  return JSON.stringify({
    prompt: options.prompt,
    ...(options.title === undefined ? {} : { title: options.title }),
    allowDelegation: options.allowDelegation ?? false,
    agent: agent ? {
      cwd: agent.cwd ?? null,
      model: agent.model ? { provider: agent.model.provider, modelId: agent.model.modelId } : null,
      thinkingLevelSpecified: agent.thinkingLevel !== undefined,
      thinkingLevel: agent.thinkingLevel ?? null,
      instructions: agent.instructions ?? null,
      maxTurnsSpecified: agent.maxTurns !== undefined,
      maxTurns: agent.maxTurns ?? null,
    } : null,
  });
}

function requestIdFor(owner: TaskId, key: string): string {
  return `fleet.subagent:${owner}:${encodeURIComponent(key)}`;
}

/** Create/reuse one child and durably admit its input. Call only from a task invocation. */
export async function startSubagent<I, S, R, H extends object>(
  runtime: TaskRuntime<I, S, R, H>, options: SubagentOptions, context: Context,
): Promise<SubagentHandle> {
  if (!options.key || !options.prompt) throw new TypeError("Subagent key and prompt must be non-empty");
  options = { ...options, title: validateSubagentTitle(options.title) };
  const signature = normalized(options);
  const requestId = requestIdFor(runtime.taskId, options.key);
  const parent = await runtime.agent(context);
  let conversationId!: ConversationId;
  await runtime.commit(async (tx) => {
    const receipt = await tx.doc(SubagentReceipts, runtime.taskId, options.key, null);
    if (receipt.signature !== undefined) {
      if (receipt.signature !== signature) throw new Error(`Subagent key ${options.key} was already used with different prompt or configuration`);
      if (receipt.conversationId === undefined) throw new Error("Incomplete subagent receipt");
      conversationId = receipt.conversationId as ConversationId;
      return;
    }
    const child = await tx.createConversation({ ownership: { kind: "task", taskId: runtime.taskId } });
    conversationId = child.id;
    if (options.title !== undefined) (await tx.doc(SubagentTitle, child.id)).title = options.title;
    const change: AgentChange = {
      ...(options.agent?.cwd === undefined ? {} : { cwd: options.agent.cwd }),
      ...(options.agent?.model === undefined ? {} : { model: options.agent.model }),
      ...(options.agent?.thinkingLevel === undefined ? {} : { thinkingLevel: options.agent.thinkingLevel }),
      ...(options.agent?.instructions === undefined ? {} : { instructions: options.agent.instructions }),
      ...(options.agent?.maxTurns === undefined ? {} : { maxTurns: options.agent.maxTurns }),
      // A remove-only override resets inherited exclusions in native configure().
      // Snapshot the parent's effective allowlist; never re-offer a denied writer.
      tools: parent.tools.filter((tool) => options.allowDelegation || tool.name !== "subagent"),
    };
    if (Object.keys(change).length) await configure(tx, child.id, change);
    receipt.signature = signature;
    receipt.requestId = requestId;
    receipt.conversationId = child.id as number;
    receipt.prompt = options.prompt;
  }, context);
  const identity = { conversationId };

  const child = await runtime.conversation(identity.conversationId, context);
  if (!child) throw new Error(`Subagent conversation ${identity.conversationId} is missing`);
  const submission = await child.submit({ type: "input", content: options.prompt, requestId }, context);
  await runtime.commit(async (tx) => {
    const receipt = await tx.doc(SubagentReceipts, runtime.taskId, options.key, null);
    const found = await tx.submissionByRequest(identity.conversationId, requestId);
    if (!found || found.id !== submission.id) throw new Error("Subagent submission receipt does not match its request");
    receipt.submissionId = found.id as number;
  }, context);
  return { key: options.key, ownerTaskId: runtime.taskId, ...identity, submissionId: submission.id, requestId, prompt: options.prompt };
}

/** Wait invocation-bound for the durable submission and return its real terminal status and answer. */
export async function waitForSubagent<I, S, R, H extends object>(
  runtime: TaskRuntime<I, S, R, H>, handle: SubagentHandle, context: Context,
): Promise<SubagentResult> {
  if (handle.ownerTaskId !== runtime.taskId) throw new Error("Subagent handle is not owned by this task");
  let owner!: ConversationRecord | undefined;
  await runtime.commit(async (tx) => { owner = await tx.conversation(handle.conversationId); }, context);
  if (!owner || owner.owner?.taskId !== runtime.taskId || owner.owner.conversationId !== runtime.conversationId) {
    throw new Error("Subagent handle is not owned by this task");
  }
  const receipt = await runtime.snapshot(SubagentReceipts, runtime.taskId, handle.key, context);
  if (receipt?.conversationId !== handle.conversationId || receipt.requestId !== handle.requestId || receipt.submissionId !== handle.submissionId || receipt.prompt !== handle.prompt) {
    throw new Error("Subagent handle does not match its durable receipt");
  }
  const child = await runtime.conversation(handle.conversationId, context);
  if (!child) throw new Error("Subagent conversation is missing");
  const submission = await (await child.submit({ type: "input", content: handle.prompt, requestId: handle.requestId }, context)).wait(context);
  if (submission.id !== handle.submissionId) throw new Error("Subagent handle does not match its durable submission");
  if (submission.status === "done" && submission.type === "input") {
    const view = await runtime.context(handle.conversationId, context, { at: submission.answer });
    const answer = view.entries.find((entry) => entry.id === submission.answer);
    if (!answer) throw new Error(`Subagent answer ${submission.answer} is missing from its child conversation context`);
    const content = answer.model?.[0]?.content;
    const text = Array.isArray(content) ? content.filter((part) => part.type === "text").map((part) => part.text).join("") : "";
    return { ...handle, status: "done", text };
  }
  return { ...handle, status: "unanswered", ...(submission.status === "unanswered" ? { reason: submission.reason } : {}) };
}
