// Slash commands. Anything that is not a known command goes to the agent as text, as in pi.
import type { SlashCommand } from "@earendil-works/pi-tui";
import { THINKING_LEVELS, type AgentExtensions, type HarnessExtensionInfo, type ThinkingLevel } from "../../fleet-sdk/src/api.ts";
import type { App } from "./app.ts";
import type { JobDef } from "../../fleet-sdk/src/jobs.ts";
import type { InstalledPack } from "../../fleet-sdk/src/packs.ts";
import { cancelOperatorInput, listOperatorInputs, replyOperatorInput } from "./operator-input.ts";
import type { OperatorInputRequest } from "../../fleet-sdk/src/operator-input.ts";
import { Panel, Picker, pickAgent, pickAgentRef, pickArchivedAgent, pickDevice, pickModel, pickSession, Prompt, secretPrompt } from "./pickers.ts";
import { c } from "./theme.ts";
import { reviewCommand } from "./pack-review.ts";

export const COMMANDS: SlashCommand[] = [
  { name: "sessions", description: "switch or create a session on this device" },
  { name: "agents", description: "switch agent: roots, forks, subagents" },
  { name: "model", description: "choose this agent's model" },
  { name: "devices", description: "switch device" },
  { name: "new", description: "new agent in this session", argumentHint: "[name]" },
  { name: "fork", description: "fork at an entry (default: the last reply)", argumentHint: "[entryId] [name]" },
  {
    name: "thinking",
    description: "set the thinking level",
    argumentHint: "<level>",
    getArgumentCompletions: (prefix) =>
      THINKING_LEVELS.filter((l) => l.startsWith(prefix)).map((l) => ({ value: l, label: l })),
  },
  { name: "compact", description: "summarize older context", argumentHint: "[instructions]" },
  { name: "reset", description: "start a fresh context", argumentHint: "[handoff note]" },
  { name: "name", description: "rename this agent", argumentHint: "<name>" },
  { name: "archive", description: "archive an agent (stops its work, hides it, deletes nothing)", argumentHint: "[agent]" },
  { name: "unarchive", description: "unarchive an agent from the archived list", argumentHint: "[agent]" },
  { name: "packs", description: "list or activate installed packs", argumentHint: "[enable|disable <pack-id>]" },
  { name: "version", description: "show the Fleet version of this device" },
  { name: "extend", description: "list or toggle individual agent extensions", argumentHint: "[enable|disable <extension-name>]" },
  { name: "tools", description: "show available tools and access" },
  { name: "readonly", description: "show or change read-only mode", argumentHint: "[on|off|toggle]" },
  { name: "max-turns", description: "show, set or clear this agent's tool-round cap", argumentHint: "[n|off]" },
  { name: "continue", description: "continue unanswered work without a new message" },
  { name: "jobs", description: "list jobs or run one", argumentHint: "[run <id> [name=value ...]]" },
  { name: "artifact", description: "download a private local artifact file, optionally open it", argumentHint: "save|open <artifact-id>" },
  { name: "pack-review", description: "inspect and decide persisted pack reviews", argumentHint: "[list|info ID|approve ID SHA256 [note]|decline ID [note]]" },
  { name: "tasks", description: "live tasks in this session" },
  { name: "inputs", description: "reply to or cancel pending operator input requests" },
  { name: "help", description: "keys and commands" },
  { name: "quit", description: "exit (the agent keeps running)" },
];

const KEYS: [string, string][] = [
  ["enter", "send; steers the agent while it works"],
  ["alt+enter", "queue as a follow-up"],
  ["esc", "interrupt foreground work"],
  ["shift+tab", "cycle thinking level"],
  ["ctrl+shift+f", "search transcript; enter/shift+enter navigate matches"],
  ["ctrl+o", "expand tool output and thinking"],
  ["ctrl+c", "clear input, or exit when empty"],
  ["ctrl+d", "exit"],
];

function extensionOwner(extension: HarnessExtensionInfo, packs: readonly InstalledPack[]) {
  return packs.find((pack) => extension.packId
    ? pack.id === extension.packId
    : pack.components.extensions.some((member) => member.id === extension.name));
}

function extensionLines(extension: HarnessExtensionInfo) {
  const lines = [
    `    ${extension.enabled ? c.secondary("● on") : c.muted("○ off")} ${c.bold(extension.title)} (${extension.name})`,
    `      ${extension.description}`,
  ];
  if (extension.prompts)
    lines.push(c.muted(`      Prompts: ${extension.prompts.filter((prompt) => prompt.enabled).length}/${extension.prompts.length} selected`));
  return lines;
}

function jobAvailable(job: JobDef, packs: readonly InstalledPack[], state?: AgentExtensions) {
  if (!job.packId) return true;
  const pack = packs.find((item) => item.id === job.packId);
  if (pack?.lifecycle === "draining") return false;
  return pack?.activation === "core" ? !!pack.active : !!state?.packs.find((item) => item.id === job.packId)?.active;
}


async function operatorInputs(app: App) {
  const sessionId = app.sessionId;
  if (!sessionId) return app.flash("Pick a session first (/sessions).", true);
  const requests = (await listOperatorInputs(app, sessionId)).filter((request) => request.state === "pending");
  if (!requests.length) return app.flash("No pending operator input requests.");
  // A single pending request skips the picker and opens the reply flow directly.
  if (requests.length === 1) return operatorInputAction(app, sessionId, requests[0]!);
  app.overlay(new Picker(
    "Pending operator inputs",
    requests.map((request) => ({
      value: request.id,
      label: request.title,
      description: `Agent #${request.agentId} · ${request.secret ? "secret" : "reply"} · ${request.prompt}`,
    })),
    (item) => {
      app.closeOverlay();
      const request = requests.find((candidate) => candidate.id === item.value)!;
      void operatorInputAction(app, sessionId, request);
    },
    () => app.closeOverlay(),
  ));
}

async function operatorInputAction(app: App, sessionId: string, request: OperatorInputRequest) {
  app.overlay(new Picker(
    request.title,
    [
      { value: "reply", label: "Reply", description: request.prompt },
      { value: "cancel", label: "Cancel request", description: "Stop waiting for this operator input" },
    ],
    (item) => {
      app.closeOverlay();
      if (item.value === "cancel") {
        void cancelOperatorInput(app, sessionId, request.id).then(
          () => app.flash("Operator input request cancelled."),
          (error) => app.flash((error as Error).message, true),
        ).finally(() => void app.refreshOperatorInputs());
        return;
      }
      void (async () => {
        let value: string | undefined;
        if (request.choices?.length && !request.secret) {
          value = await new Promise<string | undefined>((resolve) => {
            app.overlay(new Picker(
              request.title,
              request.choices!.map((choice) => ({ value: choice, label: choice })),
              (choice) => { app.closeOverlay(); resolve(choice.value); },
              () => { app.closeOverlay(); resolve(undefined); },
            ));
          });
        } else if (request.secret) {
          value = await secretPrompt(app, `${request.title} · secret`);
        } else {
          value = await app.prompt(`${request.title}: ${request.prompt}`, "");
        }
        if (value === undefined) return;
        try {
          await replyOperatorInput(app, sessionId, request.id, value);
          app.flash("Operator input submitted.");
        } catch (error) {
          app.flash((error as Error).message, true);
        } finally {
          value = "";
          // The next poll would clear the banner too; refresh right away instead.
          await app.refreshOperatorInputs();
        }
      })();
    },
    () => app.closeOverlay(),
  ));
}
/** Returns false when `text` is not a command, so the caller sends it to the agent. */
export async function runCommand(app: App, text: string): Promise<boolean> {
  const match = text.match(/^\/(\S+)\s*([\s\S]*)$/);
  const command = COMMANDS.find((c) => c.name === match?.[1]);
  if (!match || !command) return false;
  const arg = match[2].trim();
  const handle = app.handle;
  switch (command.name) {
    case "sessions":
      await pickSession(app);
      break;
    case "agents":
      pickAgent(app);
      break;
    case "model":
      await pickModel(app);
      break;
    case "devices":
      pickDevice(app);
      break;
    case "new":
      await app.run(async () => {
        const created = await app.client.session(app.sessionId!).createAgent(arg ? { name: arg } : {});
        await app.attach(app.sessionId!, created.id);
        app.flash(`New agent ${created.name}`);
      });
      break;
    case "fork": {
      const [first, ...rest] = arg.split(/\s+/).filter(Boolean);
      const explicit = first && /^\d+$/.test(first) ? Number(first) : undefined;
      const name = (explicit === undefined ? [first, ...rest] : rest).filter(Boolean).join(" ") || undefined;
      const entryId =
        explicit ?? app.model.state.entries.filter((e) => e.kind === "pi.assistant").at(-1)?.id;
      if (entryId === undefined) return app.flash("Nothing to fork yet.", true), true;
      await app.run(async () => {
        const created = await handle!.fork({ entryId, name });
        await app.attach(app.sessionId!, created.id);
        app.flash(`Forked at #${entryId} → ${created.name}`);
      });
      break;
    }
    case "thinking": {
      if (!THINKING_LEVELS.includes(arg as ThinkingLevel))
        return app.flash(`Levels: ${THINKING_LEVELS.join(", ")}`, true), true;
      await app.run(async () => {
        await handle!.configure({ thinkingLevel: arg as ThinkingLevel });
      });
      break;
    }
    case "compact":
      await app.run(async () => {
        await handle!.compact(arg || undefined);
        app.flash("Compaction requested");
      });
      break;
    case "reset":
      await app.run(async () => {
        await handle!.reset(arg || undefined);
        app.flash("New context started; history stays stored");
      });
      break;
    case "name":
      if (!arg) return app.flash("Usage: /name <name>", true), true;
      await app.run(async () => {
        await handle!.rename(arg);
        app.flash(`Agent renamed to ${arg}`);
      });
      break;
    case "archive": {
      if (!app.sessionId) return app.flash("Pick a session first (/sessions).", true), true;
      await app.run(async () => {
        const agents = await app.client.session(app.sessionId!).agents();
        const ref = arg || (await pickAgentRef(app, "Archive which agent?", agents));
        if (!ref) return;
        const result = await app.client.agent(app.sessionId!, ref).archive();
        app.archived.add(result.archived);
        app.flash(`Agent #${result.archived} archived: its work was stopped and it is hidden. Nothing was deleted; /unarchive restores it.`);
        if (app.agentId === result.archived) {
          const remaining = await app.client.session(app.sessionId!).agents();
          const fallback = remaining.find((a) => a.kind === "root") ?? remaining[0];
          if (fallback) await app.attach(app.sessionId!, fallback.id);
        }
      });
      break;
    }
    case "unarchive": {
      if (!app.sessionId) return app.flash("Pick a session first (/sessions).", true), true;
      if (arg) {
        await app.run(async () => {
          const result = await app.client.agent(app.sessionId!, arg).unarchive();
          app.archived.delete(result.unarchived);
          app.flash(`Agent #${result.unarchived} unarchived; its history and receipts are back.`);
        });
      } else await pickArchivedAgent(app, (id) => app.archived.delete(id));
      break;
    }
    case "packs": {
      const [action, ...parts] = arg.split(/\s+/).filter(Boolean);
      if (action && action !== "enable" && action !== "disable")
        return app.flash("Usage: /packs [enable|disable <pack-id>]", true), true;
      if (action && !parts.length)
        return app.flash("Usage: /packs enable|disable <pack-id>", true), true;
      await app.run(async () => {
        const packs = await app.client.packs();
        const state = handle ? await handle.extensions() : undefined;
        const id = parts.join(" ");
        if (action) {
          const pack = packs.find((item) => item.id === id);
          if (!pack) throw new Error(`Unknown pack: ${id}`);
          if (action === "enable" && pack.lifecycle === "draining") throw new Error(`${pack.title} is draining; recovery/decisions remain available, but new work is stopped.`);
          if (action === "enable" && pack.compatibilityDiagnostics?.length) throw new Error(`${pack.title}: ${pack.compatibilityDiagnostics.join("; ")}`);
          if (pack.activation === "core") {
            if (action === "enable") await app.client.activatePack(id);
            else await app.client.deactivatePack(id);
            app.flash(`${pack.title}: core ${action === "enable" ? "activated" : "deactivated"}`);
          } else {
            if (!handle) return app.flash("Pick an agent first (/sessions).", true);
            const result = await handle.setPack(id, action === "enable");
            const updated = result.packs.find((item) => item.id === id);
            app.flash(`${pack.title}: ${updated?.active ? "active" : updated?.partial ? "partial" : "inactive"}`);
          }
          return;
        }
        const lines = [c.bold(c.accent("Packs")), c.muted("Core tools stay available independently of packs."), ""];
        if (!packs.length) lines.push(c.muted("No optional packs installed."));
        for (const pack of packs) {
          const agent = state?.packs.find((item) => item.id === pack.id);
          const members = state?.extensions.filter((extension) => extensionOwner(extension, packs)?.id === pack.id) ?? [];
          const status = pack.error
            ? c.warn("✕ inactive due to error")
            : pack.activation === "core"
            ? pack.active ? c.secondary("● core active") : c.muted("○ core inactive")
            : !state ? c.muted("○ choose agent") : agent?.active ? c.secondary("● agent active") : agent?.partial ? c.warn("◐ partial") : c.muted("○ agent inactive");
          lines.push(`${status} ${c.bold(pack.title)} v${pack.version} (${pack.id})${pack.builtIn ? " · built in" : ""}`);
          if (pack.error) lines.push(`  ${c.warn(`Error: ${pack.error}`)}`);
          if (pack.lifecycle) lines.push(`  Lifecycle: ${pack.lifecycle}`);
          if (pack.compatibilityDiagnostics?.length)
            lines.push(`  Compatibility: ${pack.compatibilityDiagnostics.join("; ")}`);
          lines.push(`  ${pack.description}`);
          if (members.length) {
            lines.push(c.muted(`  Extensions · ${members.filter((extension) => extension.enabled).length}/${members.length} enabled on this agent`));
            for (const extension of members) lines.push(...extensionLines(extension));
          }
          if (pack.requires?.length) lines.push(`  Requires: ${pack.requires.join(", ")}`);
          for (const [kind, entries] of Object.entries(pack.components)) {
            const declared = kind === "extensions" ? entries.filter((entry) => !members.some((member) => member.name === entry.id)) : entries;
            if (declared.length) lines.push(`  ${kind}: ${declared.map((item) => item.title).join(", ")}`);
          }
          lines.push("");
        }
        lines.push(c.muted("/packs enable|disable <pack-id> · /extend enable|disable <extension-name> · esc close"));
        app.overlay(new Panel(() => lines, () => app.closeOverlay()));
      });
      break;
    }
    // #193: the TUI must show the Fleet version of the device it talks to, from
    // the same runtime value /healthz and `fleet --version` report (the device
    // info payload carries fleetVersion alongside durableVersion).
    case "version": {
      const fleet = app.info?.fleetVersion ?? "unknown";
      app.flash(`Fleet ${fleet} · durable ${app.info?.durableVersion ?? "unknown"} · API v${app.info?.apiVersion ?? "?"}`);
      break;
    }
    case "extend": {
      if (!handle) return app.flash("Pick a session first (/sessions).", true), true;
      const [action, ...parts] = arg.split(/\s+/).filter(Boolean);
      if (action && action !== "enable" && action !== "disable")
        return app.flash("Usage: /extend [enable|disable <extension-name>]", true), true;
      if (action && !parts.length)
        return app.flash("Usage: /extend enable|disable <extension-name>", true), true;
      await app.run(async () => {
        const state = await handle.extensions();
        const name = parts.join(" ");
        if (action) {
          const extension = state.extensions.find((item) => item.name === name);
          if (!extension) throw new Error(`Unknown extension: ${name}`);
          const owner = extensionOwner(extension, await app.client.packs());
          if (action === "enable" && owner?.lifecycle === "draining") throw new Error(`${owner.title} is draining; new work is stopped.`);
          await handle.setExtension({ name, enabled: action === "enable" });
          app.flash(`${name}: ${action === "enable" ? "enabled" : "disabled"}`);
          return;
        }
        const packs = await app.client.packs();
        const lines = [c.bold(c.accent("Extensions")), c.muted("Core tools · always available. /tools shows the full tool list."), ""];
        for (const pack of packs) {
          const members = state.extensions.filter((extension) => extensionOwner(extension, packs)?.id === pack.id);
          if (!members.length) continue;
          lines.push(`${c.bold(pack.title)} · ${members.filter((extension) => extension.enabled).length}/${members.length} enabled${pack.lifecycle === "draining" ? " · draining (new work stopped)" : ""}`);
          for (const extension of members) lines.push(...extensionLines(extension));
          lines.push("");
        }
        const standalone = state.extensions.filter((extension) => !extensionOwner(extension, packs));
        if (standalone.length) {
          lines.push(c.bold("Standalone extensions"));
          for (const extension of standalone) lines.push(...extensionLines(extension));
          lines.push("");
        }
        if (!state.extensions.length) lines.push(c.muted("No optional agent extensions."));
        if (state.builtIn.length) lines.push(c.muted(`Managed runtime: ${state.builtIn.join(", ")}`));
        lines.push("", c.muted("/extend enable|disable <extension-name> · /packs enable|disable <pack-id> · esc close"));
        app.overlay(new Panel(() => lines, () => app.closeOverlay()));
      });
      break;
    }
    case "tools":
      if (!handle) return app.flash("Pick a session first (/sessions).", true), true;
      await app.run(async () => {
        const detail = await handle.get();
        const lines = [c.bold(c.accent("Tools")), ""];
        if (!detail.tools.length) lines.push(c.muted("No tools."));
        for (const t of detail.tools)
          lines.push(`${t.offered ? c.secondary("offered") : c.muted("filtered")} · ${t.writes ? c.warn("read/write") : c.secondary("read")} · replay ${t.replay} · ${c.bold(t.name)}`, `  ${t.description}`);
        lines.push("", c.muted("esc close"));
        app.overlay(new Panel(() => lines, () => app.closeOverlay()));
      });
      break;
    case "continue":
      if (!handle) return app.flash("Pick a session first (/sessions).", true), true;
      if (arg) return app.flash("Usage: /continue", true), true;
      if (!app.info.capabilities?.includes("continue")) return app.flash("Update this core to use /continue.", true), true;
      await app.run(async () => {
        await handle.continue();
        app.flash("Continuation requested without adding a message.");
      });
      break;
    case "max-turns": {
      if (!handle) return app.flash("Pick a session first (/sessions).", true), true;
      if (arg && arg !== "off" && (!/^[1-9]\d*$/.test(arg) || !Number.isSafeInteger(Number(arg))))
        return app.flash("Usage: /max-turns [positive integer|off]", true), true;
      if (!app.info.capabilities?.includes("max-turns")) return app.flash("Update this core to use turn limits.", true), true;
      await app.run(async () => {
        const config = arg ? await handle.configure({ maxTurns: arg === "off" ? null : Number(arg) }) : await handle.config();
        app.flash(`Maximum tool rounds: ${config.maxTurns ?? "unlimited"}`);
      });
      break;
    }
    case "readonly": {
      if (!handle) return app.flash("Pick a session first (/sessions).", true), true;
      if (arg && !["on", "off", "toggle"].includes(arg))
        return app.flash("Usage: /readonly [on|off|toggle]", true), true;
      await app.run(async () => {
        const config = await handle.config();
        const value = arg === "toggle" ? !config.readOnly : arg === "on" ? true : arg === "off" ? false : config.readOnly;
        if (arg) await handle.configure({ readOnly: value });
        app.flash(`Read-only ${value ? "on" : "off"}`);
      });
      break;
    }
    case "jobs": {
      const [action, ...parts] = arg.split(/\s+/).filter(Boolean);
      app.info = await app.client.device();
      const jobs: JobDef[] | undefined = app.info.jobs;
      if (action === "run") {
        if (!handle) return app.flash("Pick a session first (/sessions).", true), true;
        if (!parts.length) return app.flash("Usage: /jobs run <id> [name=value ...]", true), true;
        const [id, ...assignments] = parts;
        const job = jobs?.find((x) => x.id === id);
        if (!job) return app.flash(jobs?.length ? `Unknown job: ${id}` : "No job catalog exists on this device.", true), true;
        const input: Record<string, string | number> = {};
        for (const spec of job.inputs) input[spec.name] = spec.default as string | number;
        for (const item of assignments) {
          const at = item.indexOf("=");
          if (at < 1) return app.flash(`Invalid input ${item}; expected name=value`, true), true;
          const key = item.slice(0, at), raw = item.slice(at + 1);
          const spec = job.inputs.find((x) => x.name === key);
          if (!spec) return app.flash(`Unknown input: ${key}`, true), true;
          if (spec.type === "integer") {
            if (!/^-?\d+$/.test(raw)) return app.flash(`${key} must be an integer`, true), true;
            input[key] = Number(raw);
          } else input[key] = raw;
        }
        await app.run(async () => {
          const [packs, state] = job.packId ? await Promise.all([app.client.packs(), handle.extensions()]) : [[], undefined] as const;
          if (!jobAvailable(job, packs, state)) throw new Error(`Job ${job.id} is unavailable: its pack is inactive or draining.`);
          const result = await handle.startJob(id, input);
          app.flash(`Started ${job.title}: ${JSON.stringify(result)}`);
        });
      } else {
        if (action) return app.flash("Usage: /jobs [run <id> [name=value ...]]", true), true;
        const lines = [c.bold(c.accent("Jobs")), ""];
        if (!jobs?.length) lines.push(c.muted("No job catalog exists on this device."));
        const needsPackState = jobs?.some((job) => job.packId);
        const [packs, state] = needsPackState
          ? await Promise.all([app.client.packs(), handle?.extensions()])
          : [[], undefined] as const;
        for (const job of jobs ?? []) {
          const active = jobAvailable(job, packs, state);
          const draining = packs.find((pack) => pack.id === job.packId)?.lifecycle === "draining";
          const status = draining ? c.warn("draining · new runs stopped") : !job.packId ? c.secondary("core · always available") : active ? c.secondary("active") : c.muted(`enable ${job.packId}`);
          lines.push(`${c.bold(job.title)} (${job.id}) · ${status}`, `  ${job.summary}`);
          for (const input of job.inputs) lines.push(`  ${input.name}: ${input.type}, default ${String(input.default)} — ${input.description}`);
        }
        lines.push("", c.muted("/jobs run <id> [name=value ...] · esc close"));
        app.overlay(new Panel(() => lines, () => app.closeOverlay()));
      }
      break;
    }
    case "artifact": {
      const [action, id, extra] = arg.split(/\s+/);
      if ((action !== "save" && action !== "open") || !id || extra)
        return app.flash("Usage: /artifact save|open <artifact-id>", true), true;
      await app.run(() => app.artifactAction(action, id));
      break;
    }
    case "pack-review":
      await app.run(() => reviewCommand(app, arg));
      break;
    case "inputs":
      if (!app.info.capabilities?.includes("operator-input"))
        app.flash("This core does not advertise operator input support. Update the core to use operator prompts.", true);
      else await app.run(() => operatorInputs(app));
      break;
    case "tasks":
      app.overlay(
        new Panel(() => {
          const tasks = app.session.state.tasks;
          const lines = [c.bold(c.accent(`Live tasks in ${app.sessionSummary()?.name ?? "session"}`)), ""];
          if (!tasks.length) lines.push(c.muted("No live tasks."));
          for (const t of tasks)
            lines.push(
              `${t.background ? c.secondary("◌ bg") : c.warn("● fg")} #${t.id} ${t.kind} ${c.muted(`agent #${t.conversationId} │ ${t.state.status}${t.state.phase ? `/${t.state.phase}` : ""}`)}`,
            );
          lines.push("", c.muted("esc close"));
          return lines;
        }, () => app.closeOverlay()),
      );
      break;
    case "help":
      app.overlay(
        new Panel(
          () => [
            c.bold(c.accent("meall fleet tui")),
            c.muted(`${app.device.id} │ ${app.device.url}`),
            "",
            ...KEYS.map(([k, d]) => `${c.secondary(k.padEnd(11))} ${d}`),
            "",
            ...COMMANDS.map((x) => `${c.secondary(`/${x.name}`.padEnd(11))} ${x.description ?? ""}`),
            "",
            c.muted("Closing Fleet TUI never stops the agent."),
          ],
          () => app.closeOverlay(),
        ),
      );
      break;
    case "quit":
      app.exit();
      break;
  }
  return true;
}
