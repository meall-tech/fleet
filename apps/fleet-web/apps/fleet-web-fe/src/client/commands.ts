// Composer slash commands follow Fleet TUI conventions. Unknown commands are sent as text.
import { THINKING_LEVELS, type ThinkingLevel } from "@sdk/api";
import {
  agentHandle,
  agentState,
  device,
  notify,
  refreshDetail,
  select,
  selected,
  sessionHandle,
  showInspector,
  ui,
} from "./store";
import type { AgentTarget } from "./composables";

/** The conversation the commands act on: the classic layout binds the global
 * store; a dock chat panel binds its own scope (client/chat.ts). */
export interface CommandScope {
  device: { value?: { info?: { capabilities?: string[] } } };
  agentHandle: { value?: { continue(): Promise<unknown>; config(): Promise<{ maxTurns?: number | null }>; configure(patch: Record<string, unknown>): Promise<{ maxTurns?: number | null }>; compact(arg?: string): Promise<unknown>; reset(arg?: string): Promise<unknown>; fork(o: { entryId: number; name?: string }): Promise<{ id: number; name?: string }>; rename(name: string): Promise<unknown> } };
  agentState: { value: { entries: Array<{ kind: string; id?: number }> } };
  sessionHandle: { value?: { createAgent(init?: { name?: string }): Promise<{ id: number; name?: string }> } };
  target: { value?: AgentTarget };
  refreshDetail?: () => Promise<void>;
}

export interface SlashCommand {
  name: string;
  args?: string;
  description: string;
  run: (arg: string) => unknown | Promise<unknown>;
}

export function buildCommands(bind: CommandScope): SlashCommand[] {
  const { agentHandle, agentState, device, sessionHandle, target } = bind;
  const refreshDetail = bind.refreshDetail ?? (async () => {});
  const need = <T>(value: T | undefined, what: string): T => {
    if (value === undefined) throw Error(`No ${what} selected`);
    return value;
  };
  return [
  {
    name: "continue",
    description: "Continue unanswered work without adding a message",
    run: async (arg) => {
      if (arg) throw Error("Usage: /continue");
      if (!device.value?.info?.capabilities?.includes("continue")) throw Error("This core needs an update to support /continue.");
      await need(agentHandle.value, "agent").continue();
      notify("Continuation requested.");
    },
  },
  {
    name: "max-turns",
    args: "[number|off]",
    description: "Show, set or clear this agent's tool-round limit",
    run: async (arg) => {
      if (arg && arg !== "off" && (!/^[1-9]\d*$/.test(arg) || !Number.isSafeInteger(Number(arg))))
        throw Error("Usage: /max-turns [positive integer|off]");
      if (!device.value?.info?.capabilities?.includes("max-turns")) throw Error("This core needs an update to support turn limits.");
      const handle = need(agentHandle.value, "agent");
      const config = arg ? await handle.configure({ maxTurns: arg === "off" ? null : Number(arg) }) : await handle.config();
      await refreshDetail();
      notify(`Maximum tool rounds: ${config.maxTurns ?? "unlimited"}.`);
    },
  },
  {
    name: "compact",
    args: "[instructions]",
    description: "Summarize older context; stored entries stay",
    run: async (arg) => {
      await need(agentHandle.value, "agent").compact(arg || undefined);
      notify("Compaction requested. /tasks shows its outcome.");
    },
  },
  {
    name: "reset",
    args: "[handoff note]",
    description: "Start a fresh context; history stays stored",
    run: async (arg) => {
      await need(agentHandle.value, "agent").reset(arg || undefined);
      notify("New context started.");
    },
  },
  { name: "tasks", description: "Open the Tasks panel", run: () => showInspector("tasks") },
  {
    name: "new",
    args: "[name]",
    description: "New agent in this workspace",
    run: async (arg) => {
      const t = need(target.value, "workspace");
      const created = await need(sessionHandle.value, "workspace").createAgent(
        arg ? { name: arg } : {},
      );
      select({ ...t, agentId: created.id });
      notify(`New agent ${created.name}.`);
    },
  },
  {
    name: "fork",
    args: "[entryId] [name]",
    description: "Fork at an entry (default: the last reply)",
    run: async (arg) => {
      const [first, ...rest] = arg.split(/\s+/).filter(Boolean);
      const explicit = first && /^\d+$/.test(first) ? Number(first) : undefined;
      const name = (explicit === undefined ? [first, ...rest] : rest).filter(Boolean).join(" ");
      const entryId =
        explicit ?? agentState.value.entries.filter((e) => e.kind === "pi.assistant").at(-1)?.id;
      if (entryId === undefined) throw Error("Nothing to fork yet");
      const t = need(target.value, "agent");
      const created = await need(agentHandle.value, "agent").fork({
        entryId,
        name: name || undefined,
      });
      select({ ...t, agentId: created.id });
      notify(`Forked at entry #${entryId}. App State stays shared.`);
    },
  },
  {
    name: "name",
    args: "<name>",
    description: "Rename this agent",
    run: async (arg) => {
      if (!arg) throw Error("Usage: /name <name>");
      await need(agentHandle.value, "agent").rename(arg);
      notify(`Agent renamed to ${arg}.`);
    },
  },
  {
    name: "model",
    description: "Choose this agent's model",
    run: () => (ui.dialog = { kind: "models" }),
  },
  {
    name: "thinking",
    args: "<level>",
    description: `Thinking level: ${THINKING_LEVELS.join(", ")}`,
    run: async (arg) => {
      if (!THINKING_LEVELS.includes(arg as ThinkingLevel))
        throw Error(`Levels: ${THINKING_LEVELS.join(", ")}`);
      await need(agentHandle.value, "agent").configure({ thinkingLevel: arg as ThinkingLevel });
      await refreshDetail();
      notify(`Thinking ${arg}. Used on the next turn.`);
    },
  },
  {
    name: "help",
    description: "How this works, keys and commands",
    run: () => (ui.dialog = { kind: "settings", section: "help" }),
  },
  ];
}

/** The classic layout's commands: bound to the selected conversation. */
export const commands = buildCommands({
  device, agentHandle, agentState, sessionHandle, target: selected, refreshDetail: () => refreshDetail(),
});

/** `/name rest` → the command and its argument, or undefined when the text is not a known command. */
export function parseCommand(text: string, list: SlashCommand[] = commands) {
  const m = text.trim().match(/^\/(\S+)\s*([\s\S]*)$/);
  const command = m && list.find((c) => c.name === m[1]);
  return command ? { command, arg: m![2].trim() } : undefined;
}
