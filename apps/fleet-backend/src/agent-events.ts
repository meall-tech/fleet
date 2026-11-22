import type { Op } from "@earendil-works/chord/delta";
import type { WireAgentEvent, WireAssistantBlock, WireAssistantMessage, WireEntry, WireMessageChange, WireNestedToolSlot, WireSnapshotEvent, WireToolSlot } from "../../fleet-sdk/src/api.js";

const messagePath = ["docs", "pi.live", "generation", "message"] as const;
const startsAt = (path: readonly (string | number)[], prefix: readonly (string | number)[]) =>
  prefix.length <= path.length && prefix.every((part, index) => path[index] === part);
const same = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b);
const sameFields = (a: object, b: object) => {
  const left = a as Record<string, unknown>, right = b as Record<string, unknown>;
  const keys = Object.keys(left);
  return keys.length === Object.keys(right).length && keys.every(key => left[key] === right[key]);
};

/** Use the producer's append operations, not a prefix scan/copy of every growing answer. */
function blockChanges(before: WireAssistantBlock | undefined, after: WireAssistantBlock, index: number, ops: readonly Op[]): WireMessageChange[] {
  if (before === after || before && sameFields(before, after)) return [];
  if (!before) return [{ type: "block", contentIndex: index, block: after }];
  const prefix = [...messagePath, "content", index];
  const changes: WireMessageChange[] = [];
  for (const op of ops) {
    if (op[0] === "r") return [{ type: "block", contentIndex: index, block: after }];
    const path = op[1];
    // An ancestor replacement/splice can reset indices or begin another attempt.
    if (startsAt(prefix, path) && (op[0] !== "p" || path.length !== messagePath.length + 1 || op[2] <= index))
      return [{ type: "block", contentIndex: index, block: after }];
    if (!startsAt(path, prefix)) continue;
    if (op[0] !== "a") return [{ type: "block", contentIndex: index, block: after }];
    if (before.type === "text" && after.type === "text" && path.length === prefix.length + 1 && path.at(-1) === "text") {
      changes.push({ type: "text_delta", contentIndex: index, delta: op[2] });
    } else if (before.type === "thinking" && after.type === "thinking" && path.length === prefix.length + 1 && path.at(-1) === "thinking") {
      changes.push({ type: "thinking_delta", contentIndex: index, delta: op[2] });
    } else if (before.type === "toolCall" && after.type === "toolCall") {
      changes.push({ type: "toolcall_delta", contentIndex: index, path: path.slice(prefix.length), delta: op[2] });
    } else return [{ type: "block", contentIndex: index, block: after }];
  }
  return changes.length ? changes : [{ type: "block", contentIndex: index, block: after }];
}

function messageChanges(before: WireAssistantMessage, after: WireAssistantMessage, ops: readonly Op[]): WireMessageChange[] {
  if (after.content.length < before.content.length)
    return [{ type: "message", message: after }];
  return after.content.flatMap((block, index) => blockChanges(before.content[index], block, index, ops));
}

function argumentsOf(entries: readonly WireEntry[], callId: string): unknown {
  for (let index = entries.length - 1; index >= 0; index--) {
    for (const message of entries[index].model ?? []) {
      if (message.role !== "assistant" || !("content" in message) || !Array.isArray(message.content)) continue;
      for (const block of message.content as readonly WireAssistantBlock[])
        if (block.type === "toolCall" && block.id === callId) return block.arguments;
    }
  }
  return undefined;
}

type Slot = WireToolSlot | WireNestedToolSlot;
const nested = (slot: Slot): slot is WireNestedToolSlot => "parentCallId" in slot;

/** Translate immutable revisions to Fleet v1 events; entries is only the bounded producer window. */
export function agentEvents(before: WireSnapshotEvent, after: WireSnapshotEvent, ops: readonly Op[], afterEntry: number): WireAgentEvent[] {
  const events: WireAgentEvent[] = [];
  if (!before.run && after.run) events.push({ type: "run_start", inputs: after.run.inputs });
  if (!before.generation && after.generation) events.push({ type: "turn_start" });
  for (const entry of after.entries) if (entry.id > afterEntry) {
    // A fast generation can commit between two watch revisions. Preserve its
    // lifecycle for v1 consumers even when no partial message was observable.
    if (entry.kind === "pi.assistant" && !before.generation?.message) {
      const message = entry.model?.find((item): item is WireAssistantMessage => item.role === "assistant" && "content" in item && Array.isArray(item.content));
      if (message) events.push({ type: "message_start", message });
    }
    events.push({ type: entry.kind === "pi.assistant" ? "message_end" : "entry_appended", entry });
  }
  const oldMessage = before.generation?.message, message = after.generation?.message;
  if (message) {
    if (!oldMessage || before.generation?.attempt !== after.generation?.attempt)
      events.push({ type: "message_start", message });
    else if (oldMessage !== message) {
      const changes = messageChanges(oldMessage, message, ops);
      if (changes.length || oldMessage.usage !== message.usage)
        events.push({ type: "message_update", usage: message.usage, changes });
    }
  }
  if (before.generation && !after.generation) events.push({ type: "turn_end" });

  const previousTools = new Map<string, Slot>([...before.tools, ...before.nestedTools ?? []].map(slot => [slot.callId, slot]));
  const currentTools = new Map<string, Slot>([...after.tools, ...after.nestedTools ?? []].map(slot => [slot.callId, slot]));
  const newEntries = after.entries.filter(entry => entry.id > afterEntry);
  for (const slot of currentTools.values()) {
    const previous = previousTools.get(slot.callId);
    if (previous === slot) continue;
    if (!previous || previous.status === "done" && slot.status !== "done") events.push({
      type: "tool_execution_start", toolCallId: slot.callId, toolName: slot.name,
      args: nested(slot) ? slot.arguments : argumentsOf(after.entries, slot.callId) ?? argumentsOf(before.entries, slot.callId) ?? {},
    });
    if (!nested(slot) && slot.status === "done") {
      if (previous?.status !== "done") events.push({ type: "tool_execution_end", toolCallId: slot.callId, toolName: slot.name, entry: newEntries.find(entry => entry.id === slot.entry) });
      continue;
    }
    const metadataChanged = !previous || previous.status !== slot.status || previous.details !== slot.details || previous.diagnostics !== slot.diagnostics
      || previous.droppedBytes !== slot.droppedBytes || previous.droppedLines !== slot.droppedLines || (nested(slot) && (!nested(previous) || previous.summary !== slot.summary || previous.arguments !== slot.arguments));
    if (metadataChanged || previous?.output !== slot.output) events.push({
      type: "tool_execution_update", toolCallId: slot.callId, toolName: slot.name, status: slot.status, taskId: slot.taskId,
      ...(nested(slot) ? { parentCallId: slot.parentCallId, parentTaskId: slot.parentTaskId, args: slot.arguments, summary: slot.summary } : {}),
      ...(previous?.output !== slot.output ? { output: { set: slot.output ?? "" } } : {}),
      details: slot.details, diagnostics: slot.diagnostics, droppedBytes: slot.droppedBytes, droppedLines: slot.droppedLines,
    });
  }
  for (const slot of previousTools.values()) if (!currentTools.has(slot.callId))
    events.push({ type: "tool_execution_end", toolCallId: slot.callId, toolName: slot.name });

  if (!same(before.inbox, after.inbox)) events.push({ type: "inbox_update", items: after.inbox });
  if (!same(before.agent, after.agent)) events.push({ type: "agent_changed", agent: after.agent });
  if (!same(before.usage, after.usage)) events.push({ type: "usage_changed", usage: after.usage });
  if (!same(before.runFailure, after.runFailure) || !same(before.compactionFailure, after.compactionFailure))
    events.push({ type: "live_failures", runFailure: after.runFailure, compactionFailure: after.compactionFailure });
  const oldRetry = before.generation?.retry, retry = after.generation?.retry;
  if (retry && !same(oldRetry, retry)) events.push({ type: "auto_retry_start", attempt: after.generation!.attempt, at: retry.at, errorMessage: retry.error });
  else if (oldRetry && !retry) events.push({ type: "auto_retry_end", attempt: before.generation!.attempt });
  if (after.generation?.deferred?.pollAt !== undefined && after.generation.deferred.pollAt !== before.generation?.deferred?.pollAt)
    events.push({ type: "deferred_poll", pollAt: after.generation.deferred.pollAt });
  for (const task of after.compactions) if (!before.compactions.some(old => old.taskId === task.taskId))
    events.push({ type: "compaction_start", taskId: task.taskId, reason: task.reason, blocking: task.blocking });
  for (const task of before.compactions) if (!after.compactions.some(current => current.taskId === task.taskId))
    events.push({ type: "compaction_end", taskId: task.taskId, reason: task.reason });
  if (before.run && !after.run) events.push({ type: "run_end", inputs: before.run.inputs });
  return events;
}
