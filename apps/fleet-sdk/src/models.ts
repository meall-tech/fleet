// Client-side reducers. Each consumes stream frames and exposes plain state plus change
// notifications, so Vue, the TUI or any other renderer can sit on top without knowing the wire.
import type {
  AgentSummary,
  DeviceStatus,
  Frame,
  InboxItem,
  NetworkDevice,
  SessionSummary,
  TaskNode,
  UsageTotals,
  WireAgentEvent,
  WireAgentState,
  WireAssistantBlock,
  WireAssistantMessage,
  WireEntry,
  WireMessageChange,
  WireNestedToolSlot,
  WireSnapshotEvent,
  WireRunFailure,
  WireCompactionFailure,
  WireUsageState,
} from "./api.js";
import { toTranscript, type LiveTool, type TranscriptItem } from "./transcript.js";

type Listener = () => void;

class Emitter {
  private listeners = new Set<Listener>();
  subscribe(fn: Listener) {
    this.listeners.add(fn);
    return () => void this.listeners.delete(fn);
  }
  protected emit() {
    for (const fn of this.listeners) fn();
  }
}

// ---------------------------------------------------------------- agent

export interface AgentViewState {
  /** Normalized transcript of the active context plus live generation and tools. */
  items: TranscriptItem[];
  /** Committed entries of the active context, ordered by id. */
  entries: WireEntry[];
  /** True between run_start and run_end (snapshot: `run` present). */
  running: boolean;
  generating: boolean;
  inbox: InboxItem[];
  agent: WireAgentState;
  usage: WireUsageState;
  retry?: { at: number; attempt: number; error: string };
  runFailure?: WireRunFailure;
  compactionFailure?: WireCompactionFailure;
  compactions: number[];
  notices: string[];
  docs: Record<string, unknown>;
  /** Set once the first snapshot arrives. */
  ready: boolean;
  /** Bumped on every fresh snapshot frame (initial load, reconnect, conversation switch). */
  snapshotEpoch: number;
  /** #162: present when the server had to bound the initial snapshot — older history exists on the
   *  device and can be fetched through `GET /v1/sessions/:s/agents/:a/entries` cursor paging. */
  historyTruncated?: { oldestDropped: number; dropped: number };
}

/** Whole seconds left until the scheduled retry fires, clamped at 0 for already-due retries. */
export function retrySecondsLeft(at: number, now: number): number {
  return Math.max(0, Math.ceil((at - now) / 1000));
}

/** Operator-facing one-line retry status, shared by the web and TUI clients. */
export function retryStatusText(
  retry: { at: number; attempt: number; error: string },
  now: number,
): string {
  return `auto-retrying (attempt ${retry.attempt}) in ${retrySecondsLeft(retry.at, now)} s: ${retry.error}`;
}

const emptyAgentState = (): AgentViewState => ({
  items: [],
  entries: [],
  running: false,
  generating: false,
  inbox: [],
  agent: {},
  usage: { models: {}, tools: {} },
  compactions: [],
  runFailure: undefined,
  compactionFailure: undefined,
  notices: [],
  docs: {},
  ready: false,
  snapshotEpoch: 0,
  historyTruncated: undefined,
});

function setPath(target: Record<string | number, unknown>, path: readonly (string | number)[], delta: string) {
  if (path.length === 0) return;
  let node = target;
  for (let i = 0; i < path.length - 1; i++) {
    const key = path[i];
    if (!Object.hasOwn(node, key) || typeof node[key] !== "object" || node[key] === null) {
      Object.defineProperty(node, key, {
        value: typeof path[i + 1] === "number" ? [] : {},
        configurable: true,
        enumerable: true,
        writable: true,
      });
    }
    node = node[key] as Record<string | number, unknown>;
  }
  const last = path[path.length - 1];
  const value = `${Object.hasOwn(node, last) ? node[last] ?? "" : ""}${delta}`;
  Object.defineProperty(node, last, { value, configurable: true, enumerable: true, writable: true });
}

export function applyMessageChange(message: WireAssistantMessage, change: WireMessageChange): WireAssistantMessage {
  if (change.type === "message") return structuredClone(change.message);
  const content = [...message.content] as WireAssistantBlock[];
  const i = change.contentIndex;
  if (change.type === "block" || change.type.endsWith("_start")) {
    content[i] = structuredClone((change as { block: WireAssistantBlock }).block);
  } else if (change.type === "text_delta") {
    const block = content[i];
    content[i] = { type: "text", text: (block?.type === "text" ? block.text : "") + change.delta };
  } else if (change.type === "thinking_delta") {
    const block = content[i];
    content[i] = {
      type: "thinking",
      thinking: (block?.type === "thinking" ? block.thinking : "") + change.delta,
    };
  } else if (change.type === "toolcall_delta") {
    const block = structuredClone(content[i] ?? { type: "toolCall", id: "", name: "", arguments: {} });
    setPath(block as unknown as Record<string, unknown>, change.path, change.delta);
    content[i] = block;
  }
  return { ...message, content };
}

export class AgentModel extends Emitter {
  state: AgentViewState = emptyAgentState();
  private entries = new Map<number, WireEntry>();
  private live?: WireAssistantMessage;
  private tools = new Map<string, LiveTool>();

  /** Apply one stream frame; returns true when state changed. */
  apply(frame: Frame): boolean {
    switch (frame.type) {
      case "snapshot":
        this.reset(frame.snapshot);
        this.state.inbox = frame.inbox;
        break;
      case "batch":
        for (const event of frame.events) this.event(event);
        break;
      case "inbox":
        this.state.inbox = frame.items;
        break;
      case "doc":
        this.state.docs = { ...this.state.docs, [frame.kind]: frame.value };
        break;
      default:
        return false;
    }
    this.rebuild();
    this.emit();
    return true;
  }

  /** Re-render without new data (for example after a UI toggle). */
  touch() {
    this.emit();
  }

  clear() {
    this.entries.clear();
    this.tools.clear();
    this.live = undefined;
    this.state = emptyAgentState();
    this.emit();
  }

  private rebuild() {
    const entries = [...this.entries.values()].sort((a, b) => a.id - b.id);
    this.state.entries = entries;
    this.state.generating = !!this.live;
    this.state.items = toTranscript(entries, this.live, this.tools);
  }

  private reset(snapshot: WireSnapshotEvent) {
    this.entries = new Map(snapshot.entries.map((entry) => [entry.id, entry]));
    this.live = snapshot.generation?.message ? structuredClone(snapshot.generation.message) : undefined;
    const tools: Array<[string, LiveTool]> = snapshot.tools.map((slot) => [
      slot.callId,
      {
        name: slot.name,
        status: slot.status,
        output: slot.output,
        details: slot.details,
        diagnostics: slot.diagnostics,
        droppedBytes: slot.droppedBytes,
        droppedLines: slot.droppedLines,
      },
    ]);
    for (const slot of snapshot.nestedTools ?? []) {
      tools.push([
        slot.callId,
        {
          name: slot.name,
          status: slot.status,
          output: slot.output,
          args: slot.arguments,
          parentCallId: slot.parentCallId,
          details: slot.details,
          diagnostics: slot.diagnostics,
          droppedBytes: slot.droppedBytes,
          droppedLines: slot.droppedLines,
          summary: slot.summary,
        },
      ]);
    }
    this.tools = new Map(tools);
    this.state.running = !!snapshot.run;
    this.state.agent = snapshot.agent;
    this.state.usage = snapshot.usage;
    this.state.retry = snapshot.generation?.retry
      ? { ...snapshot.generation.retry, attempt: snapshot.generation.attempt }
      : undefined;
    this.state.runFailure = snapshot.runFailure;
    this.state.compactionFailure = snapshot.compactionFailure;
    this.state.compactions = snapshot.compactions.map((c) => c.taskId);
    this.state.historyTruncated = snapshot.historyTruncated;
    this.state.ready = true;
    this.state.snapshotEpoch++;
  }

  /** #162: prepend older entries fetched by scroll-up history paging (`/entries` cursor pages). Only
   *  entries strictly below the oldest currently-held id are merged (a concurrent snapshot may have
   *  changed the window between the page fetch and the prepend). Head markers in fetched pages are
   *  NOT re-applied: the pages are transcript history below the live head, not a new context head.
   *  Returns the number of newly added entries and re-renders. */
  prependHistory(entries: readonly WireEntry[]): number {
    if (this.entries.size === 0) return 0;
    let min = Infinity;
    for (const id of this.entries.keys()) if (id < min) min = id;
    let added = 0;
    for (const entry of entries)
      if (entry.id < min && !this.entries.has(entry.id)) {
        this.entries.set(entry.id, entry);
        added++;
      }
    if (added) {
      this.rebuild();
      this.emit();
    }
    return added;
  }

  /** Store a committed entry. Resets (sent as message_end) and compactions start a new context head. */
  private commit(entry: WireEntry) {
    this.entries.set(entry.id, entry);
    if (entry.kind === "pi.reset" || entry.kind === "pi.compaction") {
      const head = entry.head ?? entry.id;
      for (const id of this.entries.keys()) if (id < head) this.entries.delete(id);
    }
  }

  private event(event: WireAgentEvent) {
    switch (event.type) {
      case "snapshot":
        return this.reset(event);
      case "run_start":
        this.state.running = true;
        this.state.runFailure = undefined;
        return;
      case "run_end":
        this.state.running = false;
        this.live = undefined;
        return;
      case "message_start":
        if (event.message.role === "assistant")
          this.live = structuredClone(event.message as WireAssistantMessage);
        return;
      case "message_update":
        if (!this.live)
          this.live = {
            role: "assistant",
            content: [],
            provider: "",
            model: "",
            usage: event.usage,
            stopReason: "pending",
          };
        for (const change of event.changes) this.live = applyMessageChange(this.live, change);
        this.live = { ...this.live, usage: event.usage };
        return;
      case "message_end":
        this.live = undefined;
        return this.commit(event.entry);
      case "entry_appended":
        return this.commit(event.entry);
      case "tool_execution_start":
        this.tools.set(event.toolCallId, {
          name: event.toolName,
          status: "running",
          output: "",
          args: event.args,
        });
        return;
      case "tool_execution_update": {
        const tool: LiveTool = this.tools.get(event.toolCallId) ?? {
          name: event.toolName,
          status: "running",
          output: "",
        };
        const output = event.output;
        if (output && "set" in output) tool.output = output.set;
        else if (output) tool.output = (tool.output ?? "").slice(output.trimStart ?? 0) + (output.append ?? "");
        if (event.summary?.isError) tool.status = "error";
        else if (event.status !== undefined) tool.status = event.status;
        if (event.status !== undefined) {
          tool.details = event.details;
          tool.diagnostics = event.diagnostics;
          tool.droppedBytes = event.droppedBytes;
          tool.droppedLines = event.droppedLines;
          tool.summary = event.summary;
        }
        if (event.taskId !== undefined) tool.taskId = event.taskId;
        if (event.parentTaskId !== undefined) tool.parentTaskId = event.parentTaskId;
        if (event.parentCallId !== undefined) tool.parentCallId = event.parentCallId;
        if (event.args !== undefined) tool.args = event.args;
        if (event.droppedBytes !== undefined) tool.droppedBytes = event.droppedBytes;
        if (event.droppedLines !== undefined) tool.droppedLines = event.droppedLines;
        if (event.summary !== undefined) tool.summary = event.summary;
        if (event.details !== undefined) tool.details = event.details;
        if (event.diagnostics !== undefined) tool.diagnostics = event.diagnostics;
        this.tools.set(event.toolCallId, tool);
        return;
      }
      case "live_failures":
        this.state.runFailure = event.runFailure;
        this.state.compactionFailure = event.compactionFailure;
        return;
      case "tool_execution_end":
        this.tools.delete(event.toolCallId);
        if (event.entry) this.entries.set(event.entry.id, event.entry);
        return;
      case "agent_changed":
        this.state.agent = event.agent;
        return;
      case "usage_changed":
        this.state.usage = event.usage;
        return;
      case "auto_retry_start":
        this.state.retry = { at: event.at, attempt: event.attempt, error: event.errorMessage };
        return;
      case "auto_retry_end":
        this.state.retry = undefined;
        return;
      case "compaction_start":
        if (!this.state.compactions.includes(event.taskId)) this.state.compactions.push(event.taskId);
        return;
      case "compaction_end":
        this.state.compactions = this.state.compactions.filter((id) => id !== event.taskId);
        return;
      case "task_failed":
        this.state.notices = [...this.state.notices.slice(-9), `${event.kind} failed: ${event.message}`];
        return;
      default:
        return;
    }
  }
}

// ---------------------------------------------------------------- session

export interface SessionViewState {
  agents: AgentSummary[];
  tasks: TaskNode[];
  usage: UsageTotals;
  ready: boolean;
}

export function agentLabel(agent: Pick<AgentSummary, "id" | "name">) {
  return agent.name;
}

export class SessionModel extends Emitter {
  state: SessionViewState = { agents: [], tasks: [], usage: { models: {}, tools: {} }, ready: false };

  apply(frame: Frame): boolean {
    if (frame.type === "session") {
      this.state = { agents: frame.agents, tasks: frame.tasks, usage: frame.usage, ready: true };
    } else if (frame.type === "agents") this.state = { ...this.state, agents: frame.agents };
    else if (frame.type === "tasks") this.state = { ...this.state, tasks: frame.tasks };
    else if (frame.type === "usage") this.state = { ...this.state, usage: frame.usage };
    else return false;
    this.emit();
    return true;
  }

  clear() {
    this.state = { agents: [], tasks: [], usage: { models: {}, tools: {} }, ready: false };
    this.emit();
  }

  agent(id: number) {
    return this.state.agents.find((a) => a.id === id);
  }

  /** Root → … → id, following fork parents. */
  lineage(id: number): AgentSummary[] {
    return lineage(this.state.agents, id);
  }

  foregroundBusy(agentId: number) {
    return this.state.tasks.some((t) => !t.background && t.conversationId === agentId);
  }

  backgroundTasks(agentId?: number) {
    return this.state.tasks.filter((t) => t.background && (agentId === undefined || t.conversationId === agentId));
  }
}

export function lineage(agents: readonly AgentSummary[], id: number): AgentSummary[] {
  const byId = new Map(agents.map((a) => [a.id, a]));
  const out: AgentSummary[] = [];
  const seen = new Set<number>();
  let current: number | undefined = id;
  while (current !== undefined && !seen.has(current)) {
    seen.add(current);
    const agent = byId.get(current);
    if (!agent) break;
    out.unshift(agent);
    current = agent.parentId;
  }
  return out;
}

// ---------------------------------------------------------------- network tree

export type TreeNode =
  | {
      type: "device";
      key: string;
      device: NetworkDevice;
      status: DeviceStatus;
      stale: boolean;
      children: TreeNode[];
    }
  | {
      type: "session";
      key: string;
      deviceId: string;
      session: SessionSummary;
      stale: boolean;
      children: TreeNode[];
    }
  | {
      type: "agent";
      key: string;
      deviceId: string;
      sessionId: string;
      agent: AgentSummary;
      stale: boolean;
      children: TreeNode[];
    };

export const deviceKey = (deviceId: string) => deviceId;
export const sessionKey = (deviceId: string, sessionId: string) => `${deviceId}/s/${sessionId}`;
export const agentKey = (deviceId: string, sessionId: string, agentId: number) =>
  `${deviceId}/s/${sessionId}/a/${agentId}`;

/** Nest agents under the agent they forked from or the agent whose task owns them. */
export function agentTree(deviceId: string, session: SessionSummary, stale: boolean): TreeNode[] {
  const nodes = new Map<number, Extract<TreeNode, { type: "agent" }>>();
  for (const agent of session.agents)
    nodes.set(agent.id, {
      type: "agent",
      key: agentKey(deviceId, session.id, agent.id),
      deviceId,
      sessionId: session.id,
      agent,
      stale,
      children: [],
    });
  const roots: TreeNode[] = [];
  for (const node of nodes.values()) {
    const parent = nodes.get(node.agent.parentId ?? node.agent.ownerAgentId ?? -1);
    if (parent && parent !== node) parent.children.push(node);
    else roots.push(node);
  }
  return roots;
}

export function networkTree(devices: readonly NetworkDevice[]): TreeNode[] {
  return devices.map((device) => {
    const stale = device.status !== "online";
    return {
      type: "device",
      key: deviceKey(device.id),
      device,
      status: device.status,
      stale,
      children: (device.tree?.sessions ?? []).map((session) => ({
        type: "session" as const,
        key: sessionKey(device.id, session.id),
        deviceId: device.id,
        session,
        stale,
        children: agentTree(device.id, session, stale),
      })),
    };
  });
}

export class NetworkModel extends Emitter {
  devices: NetworkDevice[] = [];
  apply(frame: Frame): boolean {
    if (frame.type !== "network") return false;
    this.devices = frame.devices;
    this.emit();
    return true;
  }
  device(id: string) {
    return this.devices.find((d) => d.id === id);
  }
  tree() {
    return networkTree(this.devices);
  }
}
