import assert from "node:assert/strict";
import { test } from "node:test";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { JevAnswer } from "../backend/jev.js";
import { askJev } from "../backend/jev.js";
import { BASH_QUESTIONS, gate, judgeOffline, OFFLINE_DANGER, register, PROMPT_META } from "../backend/index.js";

const choice = (c: string, confidence: number): JevAnswer => ({ type: "choice", choice: c, confidence, probabilities: {} });
const noul = (value: number): JevAnswer => ({ type: "noul", noul: value });

test("gate blocks irreversible effects above the confidence threshold", () => {
  const verdict = gate({ effect: choice("irreversible", 0.61), destructive_intent: noul(0.1) });
  assert.equal(verdict.block, true);
  assert.match(verdict.reason, /irreversible/);
});

test("gate leaves borderline irreversible effects unblocked (below 0.6)", () => {
  const verdict = gate({ effect: choice("irreversible", 0.59), destructive_intent: noul(0.1) });
  assert.equal(verdict.block, false);
});

test("gate blocks destructive intent at or above 0.7 even for reversible effects", () => {
  const verdict = gate({ effect: choice("reversible", 0.9), destructive_intent: noul(0.7) });
  assert.equal(verdict.block, true);
  assert.match(verdict.reason, /destructive intent/);
});

test("gate allows reversible, non-destructive commands", () => {
  const verdict = gate({ effect: choice("reversible", 0.8), destructive_intent: noul(0.2) });
  assert.equal(verdict.block, false);
  assert.match(verdict.reason, /reversible/);
});

test("gate allows read-only commands", () => {
  const verdict = gate({ effect: choice("read_only", 0.95), destructive_intent: noul(0.0) });
  assert.equal(verdict.block, false);
});

test("offline rules block destructive shell commands and allow everything else", async () => {
  for (const command of ["rm -rf doomed", "git push --force origin main", "git reset --hard", "dropdb prod", "mkfs.ext4 /dev/sda", "dd if=/dev/zero of=/dev/sda", "truncate -s 0 file"])
    assert.equal((await judgeOffline(command)).block, true, command);
  for (const command of ["ls", "cat file", "npm test", "git status", "rm single-file", "echo hi"])
    assert.equal((await judgeOffline(command)).block, false, command);
  assert.equal(OFFLINE_DANGER.test("rm -rf"), true);
});

test("the pack ships the same bounded Jev question set", () => {
  assert.deepEqual(Object.keys(BASH_QUESTIONS).sort(), ["destructive_intent", "effect"]);
  assert.equal(BASH_QUESTIONS.effect.type, "choice");
  assert.deepEqual(Object.keys(BASH_QUESTIONS.effect.criteria).sort(), ["irreversible", "read_only", "reversible"]);
  assert.equal(BASH_QUESTIONS.destructive_intent.type, "noul");
});

test("askJev needs a key or credential resolver", async () => {
  const savedTypesafe = process.env.TYPESAFE_API_KEY, savedOpenrouter = process.env.OPENROUTER_API_KEY;
  delete process.env.TYPESAFE_API_KEY; delete process.env.OPENROUTER_API_KEY;
  try {
    await assert.rejects(() => askJev({}, BASH_QUESTIONS), /Jev needs a TypeSafe\/OpenRouter API key/);
  } finally {
    if (savedTypesafe !== undefined) process.env.TYPESAFE_API_KEY = savedTypesafe;
    if (savedOpenrouter !== undefined) process.env.OPENROUTER_API_KEY = savedOpenrouter;
  }
});

test("askJev retries retryable statuses, fails open through the gate hook otherwise", async () => {
  const saved = process.env.TYPESAFE_API_KEY;
  process.env.TYPESAFE_API_KEY = "test-key";
  const calls: { status: number; body?: unknown }[] = [];
  const realFetch = globalThis.fetch;
  try {
    globalThis.fetch = (async (input: unknown) => {
      const attempt = calls.push({ status: calls.length < 2 ? 503 : 200 });
      void attempt;
      if (calls.length < 3) return { ok: false, status: calls.length === 1 ? 503 : 503, body: { cancel: async () => {} } } as unknown as Response;
      return {
        ok: true, status: 200,
        json: async () => ({ answers: { effect: choice("reversible", 0.9), destructive_intent: noul(0.1) } }),
      } as unknown as Response;
    }) as typeof fetch;
    const answers = await askJev({ command: "ls" }, BASH_QUESTIONS);
    assert.equal((answers.effect as Extract<JevAnswer, { type: "choice" }>).choice, "reversible");
    assert.ok(calls.length >= 3, "retryable status must be retried before success");
    globalThis.fetch = (async () => ({ ok: false, status: 500, body: { cancel: async () => {} } })) as typeof fetch;
    await assert.rejects(() => askJev({ command: "ls" }, BASH_QUESTIONS), /Jev HTTP 500/);
  } finally {
    globalThis.fetch = realFetch;
    if (saved === undefined) delete process.env.TYPESAFE_API_KEY; else process.env.TYPESAFE_API_KEY = saved;
  }
});

type FakeHost = Parameters<typeof register>[0];

test("register contributes the two optional safety extensions and the checklist document", async () => {
  const host = {
    packDir: join(fileURLToPath(new URL(".", import.meta.url)), ".."),
    provider: "faux",
    credentials: { read: async () => undefined },
  } as unknown as FakeHost;
  const runtime = await register(host, { abortSignal: undefined } as never);
  assert.equal(typeof runtime.quiesce, "function");
  assert.equal(typeof runtime.dispose, "function");
  const contributions = await runtime.session({ id: "test", cwd: "." } as never);
  assert.deepEqual(contributions.extensions?.map((member) => [member.extension.name, member.selection]), [
    ["system-prompts", "optional"],
    ["jev-damage-control", "optional"],
  ]);
  const promptsMember = contributions.extensions?.find((member) => member.prompts);
  assert.deepEqual(promptsMember?.prompts?.map((p) => p.id), PROMPT_META.map((p) => p.id));
  assert.ok(promptsMember?.prompts?.every((p) => p.text.length > 0));
  assert.deepEqual(contributions.documents?.map((doc) => [doc.token.definition.kind, doc.expose]), [["ext.system-prompts", "none"]]);
});
