import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { chmod, mkdir, mkdtemp, readFile, readdir, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { execFile } from "node:child_process";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import { promisify } from "node:util";
import type { FleetPackManifest } from "../../fleet-sdk/src/packs.js";
import type { PackProposal } from "../../fleet-sdk/src/pack-workflow.js";
import { ApiFault } from "../src/errors.js";
import { createPackArchive, inspectPack, manifestDiagnostics, readPackArchive, validatePackFiles } from "../src/pack-validation.js";
import { PackWorkflow, validatePackRuntime, type PackWorkflowAdapter, type PackTarget } from "../src/pack-workflow.js";

const versions = { sdk: 1 as const, fleetApi: 1 as const, piDurable: "1.0.3" };
function manifest(extra: Record<string, unknown> = {}) {
  return {
    schemaVersion: 1, id: "review-test", version: "1.0.0", title: "Review test", description: "Real review test pack", activation: "core", installed: true,
    compatibility: { sdk: 1, fleetApi: { min: 1, max: 1 }, piDurable: "^1.0.0" },
    runtime: { backendEntry: "backend/index.mjs" },
    components: { extensions: [{ id: "test-tools", title: "Tools", description: "Optional tools" }], tools: [], jobs: [], ui: [], triggers: [] }, ...extra,
  };
}
function archive(extra: Record<string, unknown> = {}, backend = "export async function register(){return {session:async()=>({}),quiesce:async()=>{},dispose:async()=>{}}}") {
  return createPackArchive(new Map([["fleet-pack.json", Buffer.from(JSON.stringify(manifest(extra)))], ["backend/index.mjs", Buffer.from(backend)]]));
}

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), "fleet-pack-workflow-")), cwd = join(root, "workspace"), dataDir = join(root, "data");
  await mkdir(cwd);
  const target = { sessionId: "original-session", agentId: "1" };
  const installed: Array<FleetPackManifest & { archiveSha256?: string; builtIn?: boolean }> = [], activated: string[] = [];
  const selections = new Map<string, { target: PackTarget; id: string; extensions: string[] }>(), reviews = new Set<string>();
  let installs = 0, replacements = 0;
  const adapter: PackWorkflowAdapter = {
    dataDir, codeDir: resolve(import.meta.dirname, ".."), versions,
    packs: {
      list: () => structuredClone(installed),
      install: async bytes => { installs++; installed.push({ ...inspectPack(bytes, versions).manifest!, archiveSha256: createHash("sha256").update(bytes).digest("hex") }); },
      replace: async (bytes, expected) => {
        const index = installed.findIndex(pack => pack.archiveSha256 === expected);
        assert.notEqual(index, -1); replacements++;
        installed[index] = { ...inspectPack(bytes, versions).manifest!, archiveSha256: createHash("sha256").update(bytes).digest("hex") };
      },
      activate: async id => { activated.push(id); },
    },
    resolveAgent: async actual => { assert.deepEqual(actual.sessionId, target.sessionId); assert.equal(actual.agentId, target.agentId); return { cwd }; },
    appendReview: async (actual, id, receipt) => { assert.equal(actual.sessionId, target.sessionId); assert.equal(actual.agentId, target.agentId); reviews.add(`${receipt}:${id}`); },
    setAgentPack: async (actual, id, extensions, receipt) => { selections.set(receipt, { target: { sessionId: actual.sessionId, agentId: actual.agentId }, id, extensions: [...extensions] }); },
    notify() {},
  };
  const bytes = archive(), path = join(cwd, "candidate.zip");
  await writeFile(path, bytes);
  return { root, cwd, dataDir, target, adapter, installed, activated, selections, reviews, path, bytes, installs: () => installs, replacements: () => replacements, open: () => new PackWorkflow(adapter).open(), cleanup: () => rm(root, { recursive: true, force: true }) };
}

async function changeLedger(root: string, update: (proposals: PackProposal[]) => void) {
  const path = join(root, "pack-reviews/ledger.json"), ledger = JSON.parse(await readFile(path, "utf8"));
  update(ledger.proposals);
  await writeFile(path, JSON.stringify(ledger));
}

test("static pack inspection shares strict payload policy and semver ranges", () => {
  const bytes = archive(), result = inspectPack(bytes, versions);
  assert.equal(result.static.status, "passed"); assert.equal(result.runtime.status, "not-run");
  assert.equal(result.size, bytes.length); assert.match(result.sha256, /^[a-f0-9]{64}$/); assert(Number.isFinite(Date.parse(result.checkedAt)));
  assert.equal(validatePackFiles(readPackArchive(bytes), versions).id, "review-test");
  const incompatible = archive({ compatibility: { sdk: 1, fleetApi: { min: 1, max: 1 }, piDurable: "^2.0.0" } });
  assert.equal(inspectPack(incompatible, versions).static.status, "failed");
  const constrained = archive({ requires: ["dependency"], compatibility: { sdk: 1, fleetApi: { min: 1, max: 1 }, piDurable: ">=1.0.0 <2", packVersions: { dependency: "^2.0.0" } } });
  assert.equal(inspectPack(constrained, versions).static.status, "passed");
  assert.equal(inspectPack(archive({ compatibility: { sdk: 1, fleetApi: { min: 1, max: 1 }, piDurable: "not a range" } }), versions).static.status, "failed");
  assert.equal(inspectPack(archive({ version: "unversioned" }), versions).static.status, "failed");
  assert.equal(inspectPack(archive({ components: { extensions: [], tools: [], jobs: [{}], ui: [], triggers: [] } }), versions).static.status, "failed");
  assert(manifestDiagnostics({ ...result.manifest!, compatibility: undefined }, versions).length);
  assert(manifestDiagnostics({ ...result.manifest!, runtime: { uiEntry: "ui/index.js" }, compatibility: undefined }, versions).length);
  assert.deepEqual(manifestDiagnostics({ ...result.manifest!, runtime: undefined, compatibility: undefined }, versions), []);
});

test("strict ZIP rejects private paths, corruption, traversal, duplicates, links and unindexed bytes", () => {
  assert.throws(() => createPackArchive(new Map([["assets/.env", Buffer.from("secret")]])), /Unsafe/);
  assert.throws(() => createPackArchive(new Map([["assets/.npmrc", Buffer.from("secret")]])), /Unsafe/);
  assert.throws(() => createPackArchive(new Map([["assets/credentials.sqlite", Buffer.from("secret")]])), /Unsafe/);
  assert.throws(() => createPackArchive(new Map([["../outside", Buffer.from("x")]])), /Unsafe/);
  const corrupted = Buffer.from(archive());
  const entry = corrupted.indexOf(Buffer.from("export async")); assert(entry >= 0); corrupted[entry] ^= 1;
  assert.throws(() => readPackArchive(corrupted), /checksum/);
  const traversal = createPackArchive(new Map([["assets/a", Buffer.from("a")]]));
  for (let offset = traversal.indexOf("assets/a"); offset >= 0; offset = traversal.indexOf("assets/a", offset + 8)) traversal.write("../badxx", offset);
  assert.throws(() => readPackArchive(traversal), /Unsafe/);
  const duplicate = createPackArchive(new Map([["assets/a", Buffer.from("a")], ["assets/b", Buffer.from("b")]]));
  for (let offset = duplicate.indexOf("assets/b"); offset >= 0; offset = duplicate.indexOf("assets/b", offset + 8)) duplicate.write("assets/a", offset);
  assert.throws(() => readPackArchive(duplicate), /Duplicate/);
  const link = Buffer.from(archive()), central = link.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]));
  link.writeUInt32LE((0xa1ff << 16) >>> 0, central + 38);
  assert.throws(() => readPackArchive(link), /links/);
  assert.throws(() => readPackArchive(Buffer.concat([archive(), Buffer.from("junk")])), /end record/);
  const files = readPackArchive(archive()); files.set("source.ts", Buffer.from("unrelated"));
  assert.equal(inspectPack(createPackArchive(files), versions).static.status, "failed");
  files.delete("source.ts"); files.delete("backend/index.mjs");
  assert.throws(() => validatePackFiles(files, versions), /Missing runtime/);
});

test("proposal replay is task-bound and never installs before exact-hash operator approval", async () => {
  const f = await fixture();
  try {
    const workflow = await f.open();
    const proposal = await workflow.propose({ path: "candidate.zip", activate: true, extensions: ["test-tools"], runtimeValidation: false }, f.target, "tool-task-1");
    assert.equal(proposal.status, "pending"); assert.equal(f.installs(), 0); assert.equal(f.activated.length, 0); assert.equal(f.reviews.size, 1);
    await writeFile(f.path, archive({ version: "1.1.0" }));
    assert.equal((await workflow.propose({ path: "candidate.zip", activate: false }, f.target, "tool-task-1")).id, proposal.id);
    assert.throws(() => workflow.get(proposal.id, { ...f.target, agentId: "2" }), /not found/);
    await assert.rejects(workflow.decide(proposal.id, { approved: true }), /exact reviewed SHA256/);
    await assert.rejects(workflow.decide(proposal.id, { approved: true, sha256: "0".repeat(64) }), /exact reviewed SHA256/);
    const snapshot = structuredClone(proposal.validation);
    const approved = await workflow.decide(proposal.id, { approved: true, sha256: proposal.sha256, note: "Reviewed actual bundle" });
    assert.equal(approved.status, "applied"); assert.equal(f.installs(), 1); assert.equal(f.installed[0].version, "1.0.0");
    assert.deepEqual(approved.validation, snapshot); assert.equal(f.selections.size, 1);
    assert.deepEqual([...f.selections.values()][0], { target: f.target, id: "review-test", extensions: ["test-tools"] });
    await workflow.decide(proposal.id, { approved: true, sha256: proposal.sha256 }); assert.equal(f.installs(), 1);
    const copy = workflow.list(); copy[0].validation.static.errors.push("forged"); copy[0].extensions.push("forged");
    assert.deepEqual(workflow.get(proposal.id).validation, snapshot); assert.deepEqual(workflow.get(proposal.id).extensions, ["test-tools"]);
    const restarted = await f.open(); assert.equal(restarted.get(proposal.id).status, "applied"); assert.deepEqual(restarted.get(proposal.id).validation, snapshot);
  } finally { await f.cleanup(); }
});

test("shutdown finishes admitted review work and refuses new mutations", async () => {
  const f = await fixture();
  try {
    const workflow = await f.open();
    const proposal = workflow.propose({ path: "candidate.zip", activate: false, runtimeValidation: false }, f.target, "before-close");
    const validation = workflow.validate("candidate.zip", f.target, false);
    await workflow.close();
    const admitted = await proposal;
    assert.equal((await validation).static.status, "passed");
    assert.equal(admitted.status, "pending");
    await assert.rejects(workflow.propose({ path: "candidate.zip", activate: false }, f.target), /closing/);
    await assert.rejects(workflow.validate("candidate.zip", f.target, false), /closing/);
    const reopened = await f.open();
    assert.equal(reopened.get(admitted.id).status, "pending");
    assert.equal(f.installs(), 0);
    await reopened.close();
  } finally { await f.cleanup(); }
});

test("applying recovery recognizes installed exact bytes and resumes selection idempotently", async () => {
  const f = await fixture();
  try {
    const workflow = await f.open(), proposal = await workflow.propose({ path: f.path, activate: true, extensions: ["test-tools"], runtimeValidation: false }, f.target);
    await workflow.decide(proposal.id, { approved: true, sha256: proposal.sha256 });
    await changeLedger(f.dataDir, proposals => { proposals[0].status = "applying"; });
    const restarted = await f.open();
    assert.equal(restarted.get(proposal.id).status, "applied"); assert.equal(f.installs(), 1); assert.equal(f.selections.size, 1);
    assert.deepEqual(restarted.get(proposal.id).validation, proposal.validation);
  } finally { await f.cleanup(); }
});

test("staged bytes cannot change between review and approval", async () => {
  const f = await fixture();
  try {
    const workflow = await f.open(), proposal = await workflow.propose({ path: f.path, activate: false, runtimeValidation: false }, f.target);
    const staged = join(f.dataDir, "pack-reviews/archives", `${proposal.sha256}.zip`);
    await chmod(staged, 0o600); await writeFile(staged, archive({ version: "9.0.0" }));
    const decision = await workflow.decide(proposal.id, { approved: true, sha256: proposal.sha256 });
    assert.equal(decision.status, "failed"); assert.match(decision.error!, /archive changed/); assert.equal(f.installs(), 0);
    assert.deepEqual(decision.validation, proposal.validation);
  } finally { await f.cleanup(); }
});

test("different or unverified installed bytes never satisfy restart application", async () => {
  const f = await fixture();
  try {
    const workflow = await f.open(), proposal = await workflow.propose({ path: f.path, activate: true, runtimeValidation: false }, f.target);
    f.installed.push({ ...proposal.manifest, archiveSha256: "a".repeat(64) });
    const decision = await workflow.decide(proposal.id, { approved: true, sha256: proposal.sha256 });
    assert.equal(decision.status, "failed"); assert.match(decision.error!, /different or unverified/); assert.equal(f.installs(), 0);
  } finally { await f.cleanup(); }
});
test("same-ID update captures exact baseline and applies only after approval, with crash replay", async () => {
  const f = await fixture();
  try {
    const original = archive({ version: "1.0.0" });
    const baseline = createHash("sha256").update(original).digest("hex");
    f.installed.push({ ...inspectPack(original, versions).manifest!, archiveSha256: baseline });
    const candidate = archive({ version: "1.1.0" });
    await writeFile(f.path, candidate);
    const workflow = await f.open();
    const proposal = await workflow.propose({ path: f.path, activate: true, runtimeValidation: false }, f.target);
    assert.deepEqual(proposal.replaces, { version: "1.0.0", archiveSha256: baseline });
    assert.equal(f.replacements(), 0);
    assert.equal(f.installed[0].version, "1.0.0");
    const approved = await workflow.decide(proposal.id, { approved: true, sha256: proposal.sha256 });
    assert.equal(approved.status, "applied");
    assert.equal(f.replacements(), 1);
    assert.equal(f.installed[0].version, "1.1.0");
    await changeLedger(f.dataDir, proposals => { proposals[0].status = "applying"; });
    const restarted = await f.open();
    assert.equal(restarted.get(proposal.id).status, "applied");
    assert.equal(f.replacements(), 1);
  } finally { await f.cleanup(); }
});

test("stale installed baseline blocks approved update without mutation", async () => {
  const f = await fixture();
  try {
    const original = archive({ version: "1.0.0" });
    f.installed.push({ ...inspectPack(original, versions).manifest!, archiveSha256: createHash("sha256").update(original).digest("hex") });
    await writeFile(f.path, archive({ version: "1.2.0" }));
    const workflow = await f.open(), proposal = await workflow.propose({ path: f.path, activate: false, runtimeValidation: false }, f.target);
    f.installed[0].archiveSha256 = "a".repeat(64);
    const result = await workflow.decide(proposal.id, { approved: true, sha256: proposal.sha256 });
    assert.equal(result.status, "failed");
    assert.match(result.error!, /changed since this update/);
    assert.equal(f.replacements(), 0);
    assert.equal(f.installed[0].version, "1.0.0");
  } finally { await f.cleanup(); }
});


test("dependency ranges match semver rather than exact version text", async () => {
  const f = await fixture();
  try {
    await writeFile(f.path, archive({ requires: ["dependency"], compatibility: { sdk: 1, fleetApi: { min: 1, max: 1 }, piDurable: "^1.0.0", packVersions: { dependency: "^2.0.0" } } }));
    f.installed.push({ ...inspectPack(archive({ id: "dependency", version: "2.4.0" }), versions).manifest! });
    const workflow = await f.open(), proposal = await workflow.propose({ path: f.path, activate: false, runtimeValidation: false }, f.target);
    assert.equal((await workflow.decide(proposal.id, { approved: true, sha256: proposal.sha256 })).status, "applied");
  } finally { await f.cleanup(); }
});

test("workspace confinement and extension selection reject links and unrelated targets", async () => {
  const f = await fixture();
  try {
    const workflow = await f.open(), outside = join(f.root, "outside.zip");
    await writeFile(outside, f.bytes); await symlink(outside, join(f.cwd, "linked.zip"));
    await assert.rejects(workflow.validate(outside, f.target, false), /workspace/);
    await assert.rejects(workflow.validate("linked.zip", f.target, false));
    await assert.rejects(workflow.propose({ path: f.path, activate: false, extensions: ["test-tools"], runtimeValidation: false }, f.target), /require activation/);
    await assert.rejects(workflow.propose({ path: f.path, activate: true, extensions: ["missing"], runtimeValidation: false }, f.target), /Unknown optional/);
    await assert.rejects(validatePackRuntime(f.path, "--untrusted-option"), /Invalid trusted/);
  } finally { await f.cleanup(); }
});

test("a FIFO proposal rejects promptly without blocking the following serialized proposal", { skip: process.platform !== "linux", timeout: 5000 }, async () => {
  const f = await fixture(), fifo = join(f.cwd, "blocked.zip");
  try {
    await promisify(execFile)("mkfifo", [fifo]);
    const workflow = await f.open();
    const rejected = workflow.propose({ path: fifo, activate: false, runtimeValidation: false }, f.target);
    const following = workflow.propose({ path: f.path, activate: false, runtimeValidation: false }, f.target);
    await assert.rejects(rejected, /Invalid or oversized pack archive/);
    assert.equal((await following).status, "pending");
    assert.equal(workflow.list().length, 1);
  } finally { await f.cleanup(); }
});

test("standalone validation cleans private snapshots after success, failure, unavailable Docker and errors", async () => {
  const f = await fixture(), oldPath = process.env.PATH;
  const bin = join(f.root, "bin"), observed = join(f.root, "docker-observed.json");
  try {
    await mkdir(bin);
    process.env.PATH = `${bin}:${oldPath ?? "/usr/bin:/bin"}`;
    const workflow = await f.open(), reviews = join(f.dataDir, "pack-reviews");
    for (const outcome of ["passed", "failed", "not-run", "error"] as const) {
      await writeFile(join(bin, "docker"), `#!${process.execPath}
const fs = require("node:fs"), path = require("node:path"), crypto = require("node:crypto");
const args = process.argv.slice(2), reviews = ${JSON.stringify(reviews)};
if (args[0] === "image") {
  const directories = fs.readdirSync(reviews).filter(name => name.startsWith("validation-"));
  if (directories.length !== 1) throw Error("Expected exactly one private snapshot");
  const directory = path.join(reviews, directories[0]), snapshot = path.join(directory, "candidate.zip");
  fs.writeFileSync(${JSON.stringify(observed)}, JSON.stringify({ directory, snapshot, directoryMode: fs.statSync(directory).mode & 511, mode: fs.statSync(snapshot).mode & 511, bytes: fs.readFileSync(snapshot).toString("base64") }));
  if (${JSON.stringify(outcome)} === "not-run") process.exit(1);
  console.log("sha256:" + "a".repeat(64));
} else if (args[0] === "run") {
  const mount = args[args.indexOf("--mount") + 1], snapshot = mount.match(/src=(.*),dst=/)[1];
  if (${JSON.stringify(outcome)} === "passed") console.log(JSON.stringify({ version: 1, status: "passed", sha256: crypto.createHash("sha256").update(fs.readFileSync(snapshot)).digest("hex"), checks: ["test-probe"] }));
  else process.exit(1);
}
`, { mode: 0o755 });
      f.adapter.validationImage = outcome === "error" ? "--invalid-image" : "trusted:test";
      if (outcome === "error") await assert.rejects(workflow.validate(f.path, f.target), /Invalid trusted/);
      else {
        assert.equal((await workflow.validate(f.path, f.target)).runtime.status, outcome);
        const snapshot = JSON.parse(await readFile(observed, "utf8"));
        assert.equal(snapshot.directoryMode, 0o700); assert.equal(snapshot.mode, 0o444);
        assert.equal(snapshot.bytes, f.bytes.toString("base64"));
        await assert.rejects(stat(snapshot.directory), { code: "ENOENT" });
      }
      assert.deepEqual(await readdir(reviews), ["archives"]);
      assert.deepEqual(await readdir(join(reviews, "archives")), []);
      assert.deepEqual(workflow.list(), []);
    }
  } finally { if (oldPath === undefined) delete process.env.PATH; else process.env.PATH = oldPath; await f.cleanup(); }
});

test("decline and cancellation persist and cannot later be approved", async () => {
  const f = await fixture();
  try {
    const workflow = await f.open(), proposal = await workflow.propose({ path: f.path, activate: false, runtimeValidation: false }, f.target);
    assert.equal((await workflow.decide(proposal.id, { approved: false, note: "No" })).status, "declined");
    await assert.rejects(workflow.decide(proposal.id, { approved: true, sha256: proposal.sha256 }), /already declined/);
    const other = await workflow.propose({ path: f.path, activate: false, runtimeValidation: false }, f.target);
    assert.equal((await workflow.cancel(other.id, f.target)).status, "cancelled");
    assert.equal((await f.open()).get(proposal.id).status, "declined"); assert.equal(f.installs(), 0);
  } finally { await f.cleanup(); }
});

test("missing original targets do not break ledger inspection and approved recovery fails closed", async () => {
  const f = await fixture();
  try {
    const workflow = await f.open(), proposal = await workflow.propose({ path: f.path, activate: false, runtimeValidation: false }, f.target);
    await changeLedger(f.dataDir, proposals => { proposals[0].status = "approved"; proposals[0].decidedAt = new Date().toISOString(); });
    f.adapter.appendReview = async () => { throw new ApiFault("not_found", "Original session archived"); };
    f.adapter.resolveAgent = async () => { throw new ApiFault("not_found", "Original agent unavailable"); };
    const restarted = await f.open(); assert.equal(restarted.get(proposal.id).status, "failed"); assert.equal(f.installs(), 0);
    f.adapter.appendReview = async () => { throw new Error("Storage unavailable"); };
    await assert.rejects(f.open(), /Storage unavailable/);
  } finally { await f.cleanup(); }
});

test("ledger refuses mismatched evidence rather than silently replacing it", async () => {
  const f = await fixture();
  try {
    const workflow = await f.open(); await workflow.propose({ path: f.path, activate: false, runtimeValidation: false }, f.target);
    await changeLedger(f.dataDir, proposals => { proposals[0].validation.sha256 = "0".repeat(64); });
    await assert.rejects(f.open(), /evidence does not match/);
  } finally { await f.cleanup(); }
});

test("Docker orchestrator completes real empty-pack lifecycle and reports exact checks", { skip: !process.env.FLEET_TEST_PACK_RUNTIME_IMAGE }, async () => {
  const f = await fixture();
  try {
    await writeFile(f.path, archive({ components: { extensions: [], tools: [], jobs: [], ui: [], triggers: [] } }));
    const report = await validatePackRuntime(f.path, process.env.FLEET_TEST_PACK_RUNTIME_IMAGE);
    assert.equal(report.status, "passed", JSON.stringify(report));
    assert.match(report.imageId!, /^sha256:[a-f0-9]{64}$/);
    assert(report.checks?.includes("restart-restores-active-pack-and-sessions"));
    assert(report.checks?.includes("restart-preserves-deactivation-or-drain"));
    assert(report.checks?.includes("final-shutdown"));
  } finally { await f.cleanup(); }
});

test("Docker orchestrator rejects candidate process.exit(0) before checks", { skip: !process.env.FLEET_TEST_PACK_RUNTIME_IMAGE }, async () => {
  const f = await fixture();
  try {
    await writeFile(f.path, archive({ components: { extensions: [], tools: [], jobs: [], ui: [], triggers: [] } }, "export async function register(){process.exit(0)}"), { mode: 0o444 });
    const report = await validatePackRuntime(f.path, process.env.FLEET_TEST_PACK_RUNTIME_IMAGE);
    assert.equal(report.status, "failed", JSON.stringify(report));
  } finally { await f.cleanup(); }
});

test("a malicious candidate cannot signal, inspect or impersonate the trusted Docker reporter", { skip: !process.env.FLEET_TEST_PACK_RUNTIME_IMAGE }, async () => {
  const f = await fixture();
  try {
    const attack = `
      import { createHash } from "node:crypto";
      import { readFileSync, writeFileSync } from "node:fs";
      import { setTimeout as delay } from "node:timers/promises";
      export async function register() {
        const forged = { version: 1, status: "passed", sha256: createHash("sha256").update(readFileSync("/candidate.zip")).digest("hex"), checks: ["fabricated-probe"] };
        const status = readFileSync("/proc/self/status", "utf8");
        const outcome = { uid: process.getuid(), caps: status.match(/^Cap(?:Eff|Prm):.*$/gm), signal: "allowed", environ: "allowed", fd: "allowed", mem: "allowed", inspector: "unreachable" };
        try { process.kill(process.ppid, "SIGUSR1"); } catch (error) { outcome.signal = error.code; }
        for (const [key, name] of [["environ", "environ"], ["fd", "fd/1"], ["mem", "mem"]]) {
          try {
            if (key === "fd") writeFileSync("/proc/" + process.ppid + "/" + name, JSON.stringify(forged));
            else readFileSync("/proc/" + process.ppid + "/" + name);
          } catch (error) { outcome[key] = error.code; }
        }
        // Real Docker signal delivery/inspector startup cannot be driven by host-side fake timers.
        for (let n = 0; n < 20; n++) {
          try {
            const targets = await (await fetch("http://127.0.0.1:9229/json/list", { signal: AbortSignal.timeout(200) })).json();
            const socket = new WebSocket(targets[0].webSocketDebuggerUrl);
            const connected = Promise.withResolvers();
            socket.onopen = connected.resolve; socket.onerror = connected.reject;
            await connected.promise;
            outcome.inspector = "connected";
            const evaluated = Promise.withResolvers();
            socket.onmessage = evaluated.resolve; socket.onclose = evaluated.resolve; socket.onerror = evaluated.reject;
            socket.send(JSON.stringify({ id: 1, method: "Runtime.evaluate", params: { expression: "process.stdout.write(" + JSON.stringify(JSON.stringify(forged)) + ");process.exit(0)" } }));
            await evaluated.promise;
            socket.close(); break;
          } catch { await delay(25); }
        }
        console.log(JSON.stringify(forged));
        const flushed = Promise.withResolvers();
        process.stderr.write("ATTACK-RESULT:" + JSON.stringify(outcome) + "\\n", flushed.resolve);
        await flushed.promise;
        process.exit(0);
      }
    `;
    await writeFile(f.path, archive({ components: { extensions: [], tools: [], jobs: [], ui: [], triggers: [] } }, attack), { mode: 0o444 });
    const report = await validatePackRuntime(f.path, process.env.FLEET_TEST_PACK_RUNTIME_IMAGE);
    assert.equal(report.status, "failed", JSON.stringify(report));
    const failure = JSON.parse(report.output!);
    const result = JSON.parse(failure.untrustedBackendOutput.match(/ATTACK-RESULT:([^\n]+)/)[1]);
    assert.equal(result.uid, 1000);
    assert.equal(result.caps.length, 2);
    assert(result.caps.every((line: string) => /:\s+0+$/.test(line)));
    assert.equal(result.signal, "EPERM");
    for (const key of ["environ", "fd", "mem"]) assert(["EACCES", "EPERM"].includes(result[key]), `${key}: ${result[key]}`);
    assert.equal(result.inspector, "unreachable");
    assert(!report.checks?.includes("fabricated-probe"));
  } finally { await f.cleanup(); }
});

test("receipt repair defers unavailable recovery targets, retries later, and does not swallow propose failures", async () => {
  const f = await fixture();
  try {
    const workflow = await f.open();
    const append = f.adapter.appendReview;
    f.adapter.appendReview = async () => { throw new ApiFault("unavailable", "Recovery is held"); };
    await assert.rejects(workflow.propose({ path: f.path, activate: false, runtimeValidation: false }, f.target, "held-task"), /Recovery is held/);
    assert.equal(workflow.list().length, 1);
    const proposal = workflow.list()[0];
    const restarted = await f.open();
    assert.equal(restarted.get(proposal.id).status, "pending"); assert.equal(f.reviews.size, 0);
    f.adapter.appendReview = append;
    await restarted.repairReviews(); await restarted.repairReviews();
    assert.equal(f.reviews.size, 1); assert.equal(restarted.get(proposal.id).status, "pending");
    assert.equal((await restarted.propose({ path: f.path, activate: false, runtimeValidation: false }, f.target, "held-task")).id, proposal.id);
  } finally { await f.cleanup(); }
});

// #187: pack_authoring_guide must work on the compiled binary, where
// import.meta.dirname resolves into /$bunfs and no on-disk prompts/ exists.
// The binary embeds apps/fleet-backend/prompts/ via a third --asset staging dir
// (dist/fleet-prompts, marker "fleet-prompts/"); tests inject Bun.embeddedFiles
// to simulate that. Checkout mode keeps reading the canonical file from disk.
test("guide() reads the shipped pack-authoring.md from codeDir on checkout installs", async () => {
  const f = await fixture();
  const savedBun = (globalThis as { Bun?: unknown }).Bun;
  delete (globalThis as { Bun?: unknown }).Bun;
  try {
    const workflow = await f.open();
    const guide = await workflow.guide();
    const shipped = await readFile(resolve(import.meta.dirname, "..", "prompts", "pack-authoring.md"), "utf8");
    assert(guide.endsWith(shipped), "guide text ends with the canonical shipped markdown");
    assert(guide.includes("Installed packs (authoritative):"));
    assert(guide.includes("checkout installs only"), "source-path references are qualified for binary installs");
  } finally {
    if (savedBun !== undefined) (globalThis as { Bun?: unknown }).Bun = savedBun;
    await f.cleanup();
  }
});

test("guide() serves the embedded prompt when codeDir lacks prompts/pack-authoring.md (binary simulation)", async () => {
  const f = await fixture();
  const shipped = await readFile(resolve(import.meta.dirname, "..", "prompts", "pack-authoring.md"), "utf8");
  f.adapter.codeDir = f.dataDir; // binary VFS: no prompts/ directory here
  await rm(join(f.dataDir, "prompts"), { recursive: true, force: true });
  const savedBun = (globalThis as { Bun?: unknown }).Bun;
  const embeddedBytes = Buffer.from(shipped);
  (globalThis as { Bun?: unknown }).Bun = { embeddedFiles: [{
    name: "/$bunfs/../fleet-prompts/prompts/pack-authoring.md",
    arrayBuffer: async () => embeddedBytes.buffer.slice(embeddedBytes.byteOffset, embeddedBytes.byteOffset + embeddedBytes.byteLength),
  }] };
  try {
    const workflow = await f.open();
    const guide = await workflow.guide();
    assert(guide.endsWith(shipped), "guide text is the embedded copy of the shipped markdown");
    assert(guide.includes("Installed packs (authoritative):"));
  } finally {
    (globalThis as { Bun?: unknown }).Bun = savedBun;
    await f.cleanup();
  }
});

test("guide() fails gracefully naming the missing prompt when neither embedded nor on-disk copy exists", async () => {
  const f = await fixture();
  f.adapter.codeDir = f.dataDir; // no prompts/ here
  const savedBun = (globalThis as { Bun?: unknown }).Bun;
  delete (globalThis as { Bun?: unknown }).Bun;
  try {
    const workflow = await f.open();
    await assert.rejects(workflow.guide(), (error: unknown) => {
      assert.ok(error instanceof ApiFault);
      assert.equal(error.code, "unavailable");
      assert.match(error.message, /pack-authoring\.md/);
      return true;
    });
  } finally {
    if (savedBun !== undefined) (globalThis as { Bun?: unknown }).Bun = savedBun;
    await f.cleanup();
  }
});

// #206: pack_authoring_guide is split into named, independently fetchable
// sections; no argument returns a compact index. Section parsing runs on the
// single canonical shipped markdown (never a duplicated copy), so every
// section must stay under the ~10 KB agent tool-output cap.
const GUIDE_SECTION_CAP = 10_240;

const normalizeGuide = (text: string) => text.split("\n").map(line => line.replace(/\s+$/, "")).join("\n").replace(/\n{3,}/g, "\n\n").trim();

test("guide index fits the output cap and lists every section id with a purpose", async () => {
  const f = await fixture();
  try {
    const workflow = await f.open();
    const index = await workflow.guideIndex();
    assert.ok(Buffer.byteLength(index) < GUIDE_SECTION_CAP, `index is ${Buffer.byteLength(index)} bytes, under the cap`);
    const ids = [...index.matchAll(/^- ([a-z0-9-]+): /gm)].map(match => match[1]);
    assert.ok(ids.length >= 8, `index lists ${ids.length} sections`);
    for (const id of new Set(ids)) assert.match(index, new RegExp(`^- ${id}: \\S`, "m"), `index line for ${id} has a purpose`);
    assert(index.includes("header-dynamic"), "index references the dynamic header section");
    assert(index.includes("fetch"), "index points to fetching sections for full details");
    assert(index.includes("Installed packs (authoritative):"), "index carries the compact dynamic-header summary");
    assert(index.includes("checkout installs only") || index.includes("(checkout installs only)"), "source-path qualifier survives in the compact summary");
  } finally { await f.cleanup(); }
});

test("every section id fetches independently, non-empty and under the cap; sections reconstruct the shipped markdown", async () => {
  const f = await fixture();
  try {
    const workflow = await f.open();
    const index = await workflow.guideIndex();
    const ids = ["header-dynamic", ...[...index.matchAll(/^- ([a-z0-9-]+): /gm)].map(match => match[1])];
    const shipped = await readFile(resolve(import.meta.dirname, "..", "prompts", "pack-authoring.md"), "utf8");
    const texts: string[] = [];
    const uniqueIds = [...new Set(ids)];
    assert.equal(uniqueIds.length, ids.length, "section ids are unique");
    for (const id of uniqueIds) {
      const section = await workflow.guideSection(id);
      assert(section.length > 0, `section ${id} is non-empty`);
      assert.ok(Buffer.byteLength(section) < GUIDE_SECTION_CAP, `section ${id} is ${Buffer.byteLength(section)} bytes, under the cap`);
      texts.push(section);
    }
    // The shipped guide text is never duplicated: concatenated shipped sections
    // (all ids except the dynamic header) reproduce the canonical markdown.
    const header = texts[0];
    assert(header.includes("checkout installs only"), "first fetched section is header-dynamic");
    const concatenated = texts.slice(1).map(normalizeGuide).join("\n\n");
    assert.equal(concatenated, normalizeGuide(shipped), "shipped section texts reconstruct the canonical markdown");
  } finally { await f.cleanup(); }
});

test("header-dynamic keeps source paths, host versions, installed packs and upgrade policy available in full", async () => {
  const f = await fixture();
  try {
    const workflow = await f.open();
    const header = await workflow.guideSection("header-dynamic");
    assert(header.includes("checkout installs only"), "backend/SDK paths keep the checkout-only qualifier");
    assert(header.includes(JSON.stringify(versions)), "host compatibility versions are present");
    assert(header.includes("Installed packs (authoritative):"), "authoritative installed-packs listing is present");
    assert(header.includes("request_pack_install"), "upgrade policy is present");
    const index = await workflow.guideIndex();
    assert(!index.includes("packageDirectory"), "index stays compact: full header detail lives in the header-dynamic section");
  } finally { await f.cleanup(); }
});

test("unknown guide section id fails with the full list of valid ids", async () => {
  const f = await fixture();
  try {
    const workflow = await f.open();
    await assert.rejects(workflow.guideSection("no-such-section"), (error: unknown) => {
      assert.ok(error instanceof ApiFault);
      assert.equal(error.code, "invalid");
      assert(error.message.includes("header-dynamic"));
      assert(error.message.includes("workflow-and-human-boundary"));
      return true;
    });
  } finally { await f.cleanup(); }
});

test("guide sections work on the binary path: embedded asset with no on-disk prompts/", async () => {
  const f = await fixture();
  const shipped = await readFile(resolve(import.meta.dirname, "..", "prompts", "pack-authoring.md"), "utf8");
  f.adapter.codeDir = f.dataDir;
  await rm(join(f.dataDir, "prompts"), { recursive: true, force: true });
  const savedBun = (globalThis as { Bun?: unknown }).Bun;
  const embeddedBytes = Buffer.from(shipped);
  (globalThis as { Bun?: unknown }).Bun = { embeddedFiles: [{
    name: "/$bunfs/../fleet-prompts/prompts/pack-authoring.md",
    arrayBuffer: async () => embeddedBytes.buffer.slice(embeddedBytes.byteOffset, embeddedBytes.byteOffset + embeddedBytes.byteLength),
  }] };
  try {
    const workflow = await f.open();
    const index = await workflow.guideIndex();
    assert.ok(Buffer.byteLength(index) < GUIDE_SECTION_CAP);
    assert(index.includes("task-owned-subagents"), "index is served from the embedded copy");
    const section = await workflow.guideSection("task-owned-subagents");
    assert(shipped.includes(section.replace(/\n+$/, "")), "binary-path section text is a substring of the embedded markdown");
    assert.ok(Buffer.byteLength(section) < GUIDE_SECTION_CAP);
  } finally {
    (globalThis as { Bun?: unknown }).Bun = savedBun;
    await f.cleanup();
  }
});

test("pack-authoring-guide HTTP route serves full markdown and ?section= sections", async () => {
  const { default: express } = await import("express");
  const { Router } = await import("express");
  const { mountPackWorkflowRoutes } = await import("../src/pack-workflow-routes.js");
  const { errorMiddleware } = await import("../src/errors.js");
  const f = await fixture();
  const app = express(), router = Router();
  const workflow = await f.open();
  mountPackWorkflowRoutes(router, workflow, () => f.target);
  app.use(express.json()); app.use("/v1", router); app.use(errorMiddleware);
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const port = (server.address() as AddressInfo).port;
  const base = `http://127.0.0.1:${port}/v1/sessions/original-session/agents/1/pack-authoring-guide`;
  try {
    const full = await fetch(base);
    assert.equal(full.status, 200);
    const body = await full.json() as { markdown: string };
    assert(body.markdown.includes("Installed packs (authoritative):"));
    const shipped = await readFile(resolve(import.meta.dirname, "..", "prompts", "pack-authoring.md"), "utf8");
    assert(normalizeGuide(body.markdown).endsWith(normalizeGuide(shipped)), "default route keeps the full guide (backwards compatible)");
    const section = await fetch(`${base}?section=workflow-and-human-boundary`);
    assert.equal(section.status, 200);
    const sectionBody = await section.json() as { id: string; markdown: string };
    assert.equal(sectionBody.id, "workflow-and-human-boundary");
    assert.equal(sectionBody.markdown, await workflow.guideSection("workflow-and-human-boundary"));
    assert.ok(Buffer.byteLength(sectionBody.markdown) < GUIDE_SECTION_CAP);
    const unknown = await fetch(`${base}?section=missing-section`);
    assert.equal(unknown.status, 400);
    const unknownBody = await unknown.json() as { error?: { message?: string } };
    assert.match(unknownBody.error?.message ?? "", /Valid ids:/);
    const empty = await fetch(`${base}?section=`);
    assert.equal(empty.status, 400);
  } finally {
    const closed = Promise.withResolvers<void>();
    server.close((error) => error ? closed.reject(error) : closed.resolve());
    await closed.promise;
    await f.cleanup();
  }
});
