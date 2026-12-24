import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFAULT_SETTINGS, lineFingerprint, normalizeStreamCommand, parseStreamLine, toolAllowed, validateModel, validateProvider, validateQuestions, validateSettingsPatch, validateThresholds, validateToolAllowlist, ALLOWABLE_TOOLS } from "../backend/settings.js";

test("stream commands are bounded and safe", () => {
  assert.equal(normalizeStreamCommand("kubectl logs -f deploy/api"), "kubectl logs -f deploy/api");
  assert.equal(normalizeStreamCommand("   "), null);
  assert.equal(normalizeStreamCommand(""), null);
  assert.equal(normalizeStreamCommand(null), null);
  assert.throws(() => normalizeStreamCommand("echo\0x"), /NUL/);
  assert.throws(() => normalizeStreamCommand("x".repeat(2001)), /2000/);
  assert.throws(() => normalizeStreamCommand(42), /expected text/);
});

test("question shapes are validated with the three decision criteria", () => {
  assert.deepEqual(validateQuestions(DEFAULT_SETTINGS.questions), DEFAULT_SETTINGS.questions);
  assert.throws(() => validateQuestions({}), /verdict/);
  assert.throws(() => validateQuestions({ verdict: { type: "score" } }), /choice/);
  assert.throws(() => validateQuestions({ verdict: { type: "choice", instructions: "x", criteria: { normal: "a", suspicious: "b" } } }), /criteria\.incident/);
  assert.throws(() => validateQuestions({ verdict: { type: "choice", instructions: "x", criteria: { normal: "a", suspicious: "b", incident: "c", extra: "d" } } }), /only contain/);
  assert.throws(() => validateQuestions({ verdict: { type: "choice", instructions: "x", criteria: DEFAULT_SETTINGS.questions.verdict.criteria } }), /impact/);
  assert.throws(() => validateQuestions({ verdict: DEFAULT_SETTINGS.questions.verdict, impact: { type: "choice" } }), /noul/);
});

test("provider, model, thresholds and allowlist validate with bounded values", () => {
  assert.equal(validateProvider("openrouter"), "openrouter");
  assert.throws(() => validateProvider("typesafe2"), /provider/);
  assert.equal(validateModel("jev-latest"), "jev-latest");
  assert.throws(() => validateModel("bad model"), /model/);
  assert.deepEqual(validateThresholds({}), DEFAULT_SETTINGS.thresholds);
  assert.throws(() => validateThresholds({ incidentThreshold: 0 }), /incidentThreshold/);
  assert.throws(() => validateThresholds({ windowMs: 1 }), /windowMs/);
  assert.throws(() => validateThresholds({ jevConcurrency: 99 }), /jevConcurrency/);
  assert.deepEqual(validateToolAllowlist(undefined), [...ALLOWABLE_TOOLS]);
  assert.throws(() => validateToolAllowlist(["rm_rf"]), /must be among/);
  assert.throws(() => validateToolAllowlist("bash"), /array/);
  assert.deepEqual(validateToolAllowlist(["bash", "bash", "deploy"]), ["bash", "deploy"]);
});

test("a valid settings patch applies; invalid patches are rejected without any state change", () => {
  const patch = validateSettingsPatch({
    questions: DEFAULT_SETTINGS.questions,
    provider: "typesafe",
    thresholds: { suspiciousThreshold: 4 },
    toolAllowlist: ["bash", "deploy"],
    streamCommand: "tail -f app.log",
  }, DEFAULT_SETTINGS);
  assert.equal(patch.settings.provider, "typesafe");
  assert.equal(patch.settings.thresholds.suspiciousThreshold, 4);
  assert.equal(patch.streamCommandChanged, true);
  assert.deepEqual(patch.settings.toolAllowlist, ["bash", "deploy"]);
  assert.throws(() => validateSettingsPatch({ bogus: true }, DEFAULT_SETTINGS), /unknown settings key/);
  assert.throws(() => validateSettingsPatch({ thresholds: { incidentThreshold: 0 } }, DEFAULT_SETTINGS), /incidentThreshold/);
  assert.throws(() => validateSettingsPatch({ provider: "nope" }, DEFAULT_SETTINGS), /provider/);
  assert.throws(() => validateSettingsPatch("nope", DEFAULT_SETTINGS), /must be an object/);
  const unchanged = validateSettingsPatch({ playbook: "Custom playbook." }, DEFAULT_SETTINGS);
  assert.equal(unchanged.streamCommandChanged, false);
});

test("line parsing handles JSON lines, plain text, malformed JSON and normalization", () => {
  const json = parseStreamLine('{"service":"checkout","severity":"ERROR","message":"boom","httpRequest":{"requestMethod":"POST","requestUrl":"/x","status":500},"errorType":"DbError","timestamp":"2026-01-01T00:00:00Z"}');
  assert.equal(json.service, "checkout");
  assert.equal(json.severity, "ERROR");
  assert.equal(json.message, "boom");
  assert.equal(json.status, 500);
  assert.equal(json.method, "POST");
  assert.equal(json.route, "/x");
  assert.equal(json.errorType, "DbError");
  assert.match(json.insertId, /^stream-/);
  assert.equal(json.insertId, parseStreamLine('{"service":"checkout","severity":"ERROR","message":"boom","httpRequest":{"requestMethod":"POST","requestUrl":"/x","status":500},"errorType":"DbError","timestamp":"2026-01-01T00:00:00Z"}').insertId);

  const minimal = parseStreamLine('{"service":"api","message":"hello"}');
  assert.equal(minimal.severity, "INFO");
  assert.equal(minimal.status, null);

  const malformed = parseStreamLine('{"service": truncated');
  assert.equal(malformed.service, "stream");
  assert.equal(malformed.severity, "INFO");
  assert.equal(malformed.message, '{"service": truncated');

  const plainError = parseStreamLine("Exception while handling cart");
  assert.equal(plainError.severity, "ERROR");
  assert.equal(plainError.method, null);
  const warn = parseStreamLine("Warning: retrying");
  assert.equal(warn.severity, "WARNING");

  const outOfRange = parseStreamLine('{"httpRequest":{"status":9999},"message":"x"}');
  assert.equal(outOfRange.status, null);
});

test("tool allowlist is a hard per-call gate", () => {
  assert.equal(toolAllowed(["bash", "deploy"], "bash"), true);
  assert.equal(toolAllowed(["deploy"], "bash"), false);
  assert.equal(toolAllowed(DEFAULT_SETTINGS.toolAllowlist, "query_logs"), true);
  // The CodingTools file tools are implicitly attached to incident agents; the default allowlist gates them in.
  for (const tool of ["read", "write", "edit"] as const)
    assert.equal(toolAllowed(DEFAULT_SETTINGS.toolAllowlist, tool), true, `${tool} stays usable by default`);
  assert.equal(toolAllowed(["bash", "deploy"], "read"), false, "an explicitly narrowed allowlist still blocks file tools");
  for (const tool of ["read", "write", "edit"] as const) assert.ok((ALLOWABLE_TOOLS as readonly string[]).includes(tool));
});

test("line fingerprints are stable and short", () => {
  assert.equal(lineFingerprint("abc").length, 24);
  assert.equal(lineFingerprint("abc"), lineFingerprint("abc"));
  assert.notEqual(lineFingerprint("abc"), lineFingerprint("abd"));
});
