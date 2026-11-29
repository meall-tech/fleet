// The /archive and /unarchive commands: registration, guards and happy-path wiring against a stub app.
import test from "node:test";
import assert from "node:assert/strict";
import { COMMANDS, runCommand } from "../src/commands.ts";
import type { App } from "../src/app.ts";
import type { AgentSummary } from "../../fleet-sdk/src/api.ts";

const agents = (ids: number[]): AgentSummary[] =>
  ids.map((id) => ({ id, name: `Agent #${id}`, named: false, kind: "root", busy: false, background: 0 }));

/** Minimal App stub: only what runCommand's archive paths touch. */
function stubApp(agents: AgentSummary[] = [], archived: AgentSummary[] = []) {
  const flashes: { text: string; error: boolean }[] = [];
  const app = {
    sessionId: "s1",
    agentId: 1,
    archived: new Set<number>(),
    attach: async () => {},
    flash(text: string, error = false) {
      flashes.push({ text, error });
    },
    run: (fn: () => Promise<unknown>) => fn(),
    client: {
      session: () => ({
        agents: async (filter?: string) => (filter === "archived" ? archived : agents),
      }),
      agent: (_session: string, ref?: string) => ({
        archive: async () => ({ archived: Number(ref) || (agents[0]?.id ?? 1) }),
        unarchive: async () => ({ unarchived: archived[0]?.id ?? 1 }),
      }),
    },
  };
  return { app: app as unknown as App, flashes };
}

test("the TUI exposes /archive and /unarchive", () => {
  assert.ok(COMMANDS.some((c) => c.name === "archive"));
  assert.ok(COMMANDS.some((c) => c.name === "unarchive"));
});

test("/archive archives the current session's named agent and reports the abort-then-archive semantics", async () => {
  const { app, flashes } = stubApp(agents([1, 2]));
  assert.equal(await runCommand(app, "/archive 2"), true);
  assert.equal(flashes.length, 1);
  assert.match(flashes[0].text, /Agent #2 archived/);
  assert.match(flashes[0].text, /Nothing was deleted/);
  assert.equal(app.archived.has(2), true);
});

test("/unarchive restores an agent from the archived list", async () => {
  const { app, flashes } = stubApp(agents([1]), agents([3]));
  assert.equal(await runCommand(app, "/unarchive 3"), true);
  assert.match(flashes[0].text, /Agent #3 unarchived/);
  assert.equal(app.archived.has(3), false);
});

test("archive commands need a session first", async () => {
  const { app, flashes } = stubApp();
  (app as unknown as { sessionId?: string }).sessionId = undefined;
  assert.equal(await runCommand(app, "/archive"), true);
  assert.ok(flashes[0].error);
  assert.match(flashes[0].text, /Pick a session first/);
  assert.equal(await runCommand(app, "/unarchive 3"), true);
  assert.match(flashes[1].text, /Pick a session first/);
});
