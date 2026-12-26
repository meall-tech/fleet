import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import { once } from "node:events";
import { after, before, test } from "node:test";
import { askJev } from "../backend/jev.js";

let server: Server;
let url: string;
const calls: { path: string; body: Record<string, unknown>; authorization: string | null }[] = [];
let responses: { status: number; body?: unknown }[] = [];

const QUESTIONS = {
  verdict: { type: "choice" as const, instructions: "classify", criteria: { normal: "n", suspicious: "s", incident: "i" } },
};

let previousEnv: { typesafe?: string; openrouter?: string };

before(async () => {
  previousEnv = { typesafe: process.env.TYPESAFE_API_KEY, openrouter: process.env.OPENROUTER_API_KEY };
  process.env.TYPESAFE_API_KEY = "test-key";
  delete process.env.OPENROUTER_API_KEY;
  server = createServer((req, res) => {
    let data = "";
    req.on("data", (chunk) => { data += chunk; });
    req.on("end", () => {
      const response = responses.shift() ?? { status: 200, body: { answers: { verdict: { type: "choice", choice: "normal", confidence: 1, probabilities: { normal: 1 } } } } };
      calls.push({ path: req.url ?? "", body: JSON.parse(data || "{}"), authorization: req.headers.authorization ?? null });
      res.writeHead(response.status, { "content-type": "application/json" });
      res.end(JSON.stringify(response.body ?? {}));
    });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  url = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});

after(() => {
  server.close();
  if (previousEnv.typesafe === undefined) delete process.env.TYPESAFE_API_KEY; else process.env.TYPESAFE_API_KEY = previousEnv.typesafe;
  if (previousEnv.openrouter === undefined) delete process.env.OPENROUTER_API_KEY; else process.env.OPENROUTER_API_KEY = previousEnv.openrouter;
});

test("success answers every declared question", async () => {
  responses = [{ status: 200, body: { answers: { verdict: { type: "choice", choice: "incident", confidence: 0.9, probabilities: { incident: 0.9 } } } } }];
  const answers = await askJev({ message: "boom" }, QUESTIONS, undefined, undefined, {
    provider: "typesafe", endpoints: { typesafe: url, openrouter: url },
  });
  assert.equal(answers.verdict.choice, "incident");
  assert.equal(calls[0].authorization, "Bearer test-key");
  assert.equal(calls[0].body.model, "jev-latest");
});

test("429/502/503/529 are retried with backoff up to three attempts", async () => {
  for (const status of [429, 502, 503, 529]) {
    responses = [
      { status, body: {} }, { status, body: {} },
      { status: 200, body: { answers: { verdict: { type: "choice", choice: "normal", confidence: 1, probabilities: { normal: 1 } } } } },
    ];
    const started = Date.now();
    const answers = await askJev({ x: 1 }, QUESTIONS, undefined, undefined, {
      provider: "typesafe", model: "custom", endpoints: { typesafe: url, openrouter: url },
    });
    assert.ok(Date.now() - started >= 1200, `backoff should wait between attempts for ${status}`);
    assert.equal(answers.verdict.choice, "normal");
    assert.equal(calls.at(-1)?.body.model, "custom");
  }
});

test("persistent retryable status is a terminal failure after three attempts", async () => {
  responses = Array.from({ length: 5 }, () => ({ status: 429, body: {} }));
  await assert.rejects(() => askJev({ x: 1 }, QUESTIONS, undefined, undefined, {
    provider: "typesafe", endpoints: { typesafe: url, openrouter: url },
  }), /Jev HTTP 429/);
});

test("a non-retryable error status fails immediately", async () => {
  responses = [{ status: 401, body: { error: "bad key" } }];
  await assert.rejects(() => askJev({ x: 1 }, QUESTIONS, undefined, undefined, {
    provider: "typesafe", endpoints: { typesafe: url, openrouter: url },
  }), /Jev HTTP 401/);
});

test("a missing or mistyped answer is rejected", async () => {
  responses = [{ status: 200, body: { answers: {} } }];
  await assert.rejects(() => askJev({ x: 1 }, QUESTIONS, undefined, undefined, {
    provider: "typesafe", endpoints: { typesafe: url, openrouter: url },
  }), /Jev answer missing/);
});

test("provider selection ignores the unselected credential", async () => {
  responses = [{ status: 200, body: { answers: { verdict: { type: "choice", choice: "normal", confidence: 1, probabilities: { normal: 1 } } } } }];
  await assert.rejects(() => askJev({ x: 1 }, QUESTIONS, undefined, undefined, {
    provider: "openrouter", endpoints: { typesafe: url, openrouter: url },
  }), /credential/);
});

test("provider selection without an explicit credential uses the selected provider only", async () => {
  responses = [{ status: 200, body: { answers: { verdict: { type: "choice", choice: "normal", confidence: 1, probabilities: { normal: 1 } } } } }];
  process.env.OPENROUTER_API_KEY = "test-openrouter";
  const answers = await askJev({ x: 1 }, QUESTIONS, undefined, undefined, {
    provider: "openrouter", endpoints: { typesafe: "http://127.0.0.1:1", openrouter: url },
  });
  assert.equal(calls.at(-1)?.authorization, "Bearer test-openrouter");
  assert.equal(answers.verdict.choice, "normal");
});
