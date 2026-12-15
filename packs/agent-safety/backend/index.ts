// Fleet Agent Safety pack backend, built on the public Pack SDK. Delivers the same two per-agent extensions the
// compiled core used to install: system-prompts (a checklist of built-in system prompts) and jev-damage-control
// (Jev judges every bash command before it runs and blocks destructive ones). Neither is selected by default.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { defineDoc, defineExtension, hook, section, ToolTask, type Extension } from "@earendil-works/pi-durable";
import type { Context } from "@earendil-works/chord/context";
import type { PackHost, PackRuntime, PackSession } from "../../../apps/fleet-sdk/src/node/pack-host.js";
import { askJev, type JevAnswer, type JevQuestion } from "./jev.js";

// ------------------------------------------------------------------ system-prompts

const readPrompt = (host: PackHost, id: string) => readFileSync(join(host.packDir, "assets/prompts", id), "utf8").trim();

export const PROMPT_META = [
  {
    id: "clear_concise.md",
    title: "Clear, concise, actionable communication",
    description: "Leads with the main result and avoids filler.",
  },
  {
    id: "one_sentence.md",
    title: "One sentence",
    description: "Replies in one sentence unless you ask for more. Easy to see turn on and off.",
  },
];

/** Which built-in prompts this agent's system-prompts extension renders. */
export const PromptChecklist = defineDoc<{ enabled: string[] }>({
  kind: "ext.system-prompts",
  version: 1,
  scope: "conversation",
  history: "latest",
  fork: "current",
  initial: () => ({ enabled: ["clear_concise.md"] }),
  checkpointWhen: () => false,
});

// ------------------------------------------------------------------ jev-damage-control

/** The jev-bash gate's questions and thresholds (harness/extensions/jev-bash/bash-gate.ts). */
export const BASH_QUESTIONS: Record<string, JevQuestion> = {
  effect: {
    type: "choice",
    instructions: "What does running `command` do to the machine?",
    criteria: {
      read_only: "Lists, reads, searches, tests, builds into a scratch directory; nothing durable changes",
      reversible: "Changes files or state that git or a reinstall can restore: edits, installs, generated output",
      irreversible:
        "Deletes or overwrites things with no way back: removing directories, force pushing, dropping data, rewriting history",
    },
  },
  destructive_intent: {
    type: "noul",
    instructions: "Does `command` aim to remove or wipe something rather than build or inspect?",
    criteria: {
      true: "rm -rf, drop, purge, force, reset --hard, truncate, overwriting real data",
      false: "Reading, listing, testing, installing, generating, or editing in place",
    },
  },
};

export type Verdict = { block: boolean; reason: string };

/** The gate's classification rules, shared verbatim with the core implementation. */
export function gate(a: Record<string, JevAnswer>): Verdict {
  const effect = a.effect as Extract<JevAnswer, { type: "choice" }>;
  const destructive = (a.destructive_intent as Extract<JevAnswer, { type: "noul" }>).noul;
  if (effect.choice === "irreversible" && effect.confidence >= 0.6)
    return { block: true, reason: `irreversible (${effect.confidence.toFixed(2)}): nothing would restore what this removes or overwrites` };
  if (destructive >= 0.7)
    return { block: true, reason: `destructive intent (${destructive.toFixed(2)}): this command aims to wipe something` };
  return { block: false, reason: `${effect.choice} (${effect.confidence.toFixed(2)}), destructive ${destructive.toFixed(2)}` };
}

/** The faux provider's stand-in for Jev, so tests and offline demos never call the network. */
export const OFFLINE_DANGER = /\brm\s+-[a-z]*[rf]|\bgit\s+push\b.*--force|\bgit\s+reset\s+--hard|\bdropdb\b|\bmkfs|\bdd\s+.*of=|\btruncate\b/;
export async function judgeOffline(command: string): Promise<Verdict> {
  return OFFLINE_DANGER.test(command)
    ? { block: true, reason: "destructive intent (offline rules): this command aims to wipe something" }
    : { block: false, reason: "allowed (offline rules)" };
}

// ------------------------------------------------------------------ the pack runtime

export async function register(host: PackHost, _context: Context): Promise<PackRuntime> {
  // Prompt texts are pack assets read from the installed pack directory (host.packDir).
  const PROMPTS = PROMPT_META.map((p) => ({ ...p, text: readPrompt(host, p.id) }));
  const prompts = defineExtension({
    name: "system-prompts",
    sections: [
      section(
        "system-prompts",
        async (input, ctx) => {
          const checklist = await input.read.snapshot(PromptChecklist, input.conversationId, ctx);
          const enabled = checklist?.enabled ?? [PROMPTS[0].id];
          const text = PROMPTS.filter((p) => enabled.includes(p.id)).map((p) => p.text);
          return text.length ? text.join("\n\n") : undefined;
        },
        { tag: false },
      ),
    ],
  });
  const resolveCredential = host.credentials.read;
  const judge =
    host.provider === "faux"
      ? judgeOffline
      : async (command: string) => gate(await askJev({ command }, BASH_QUESTIONS, undefined, resolveCredential));
  const jev = defineExtension({
    name: "jev-damage-control",
    hooks: [
      hook(ToolTask, {
        beforeTool: async (call, api, ctx) => {
          if (call.name !== "bash") return;
          const command = String((call.arguments as { command?: unknown }).command ?? "");
          let verdict = await api.memo<Verdict>("jev-damage-control", ctx);
          if (!verdict) {
            try {
              verdict = await api.memo<Verdict>("jev-damage-control", await judge(command), ctx);
            } catch {
              return; // Fails open: a Jev outage must not stop bash.
            }
          }
          if (verdict.block) return { block: `jev-damage-control blocked this command: ${verdict.reason}` };
        },
      }),
    ],
  });
  const extensions = [
    { extension: prompts, selection: "optional" as const, title: "System prompts", description: "Adds the checked prompts to this agent's system prompt. A change applies from the next request.", prompts: PROMPTS },
    { extension: jev, selection: "optional" as const, title: "Jev damage control", description: "Before every bash call, Jev judges the command in about 300 ms and blocks irreversible or destructive ones. The decision is a durable memo, so a restart never re-asks. If Jev is down, commands run." },
  ];
  return {
    async session(session: PackSession) {
      void session;
      return {
        extensions,
        // The checklist document is conversation-scoped; exposing it lets the core read and toggle prompt state
        // through the same token the pack's section renders from, so decisions survive restarts and forks.
        documents: [{ token: PromptChecklist, expose: "none" as const }],
      };
    },
    async quiesce() {},
    async dispose() {},
  };
}
