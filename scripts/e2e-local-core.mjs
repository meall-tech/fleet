#!/usr/bin/env node
// Disposable local Fleet core for end-to-end pack tests (no Docker needed).
//
//   node scripts/e2e-local-core.mjs --pack .fleet/github-issues/dist/fleet-project-github-issues-1.1.1.zip
//   node scripts/e2e-local-core.mjs --pack <zip> --job github-issue-create --theme "..." --fixture receipt
//
// Runs a real core in a temp FLEET_HOME on a free port, installs the exact ZIP
// (SHA256 checked), activates it, creates sessions, runs a declared job, restarts
// the core and verifies recovery, then deactivates, drains and deletes everything.
// `gh` is replaced by a fixture stub so no GitHub credentials or writes are used.
import { createHash, randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const argv = process.argv.slice(2);
const flag = (name, fallback) => {
  const i = argv.indexOf(`--${name}`);
  return i === -1 ? fallback : argv[i + 1];
};
const has = (name) => argv.includes(`--${name}`);
const packZip = flag("pack", "");
const jobId = flag("job", "");
const theme = flag("theme", "Stub request for local e2e testing");
const repository = flag("repository", "meall-tech/fleet");
const fixture = flag("fixture", "receipt"); // receipt | failure
const issue = Number(flag("issue", "5"));
const gitFixture = has("git-fixture");
const keep = has("keep");

const log = (step, detail = "") => console.log(`${step.padEnd(34)} ${detail}`);
const assert = (condition, message) => {
  if (!condition) throw new Error(message);
};

const backendDir = resolve(import.meta.dirname, "..", "apps", "fleet-backend");
const root = mkdtempSync(join(tmpdir(), "fleet-e2e-"));
const paths = {
  root,
  home: join(root, "home"),
  data: join(root, "data"),
  workspace: join(root, "workspace"),
  bin: join(root, "bin"),
};
for (const dir of Object.values(paths)) mkdirSync(dir, { recursive: true });

const realGit = (process.env.PATH ?? "").split(":").filter((entry) => entry && entry !== paths.bin)
  .map((entry) => join(entry, "git")).find((candidate) => existsSync(candidate));
if (!realGit) throw new Error("git is required for the local core e2e harness");
const token = randomBytes(32).toString("hex");
let port;
let child;

function stubGithub() {
  const digest = createHash("sha256").update(JSON.stringify([repository, theme])).digest("hex");
  const marker = `<!-- fleet-issue:${digest} -->`;
  const issues =
    fixture === "receipt"
      ? [[{ number: 42, state: "open", title: "Already filed request", body: `Investigated earlier.\n\n${marker}`, html_url: `https://github.com/${repository}/issues/42` }]]
      : [[{ number: 7, state: "closed", title: "Unrelated earlier work", body: "Nothing to do with it.", html_url: `https://github.com/${repository}/issues/7` }]];
  const fixtures = {
    [`repos/${repository}/issues`]: issues,
    [`repos/${repository}/labels`]: [[{ name: "bug" }, { name: "enhancement" }]],
    [`repos/${repository}/pulls`]: [[]],
    [`repos/${repository}/issues/5/timeline`]: [[]],
    [`repos/${repository}/issues/${issue}`]: {
      number: issue,
      state: "open",
      title: "Fixture issue for local e2e",
      body: "Implement the fixture change.",
      html_url: `https://github.com/${repository}/issues/${issue}`,
    },
    [`repos/${repository}/issues/${issue}/timeline`]: [[]],
    [`repos/${repository}`]: { default_branch: "main", full_name: repository },
  };
  writeFileSync(join(root, "gh-fixtures.json"), JSON.stringify(fixtures));
  writeFileSync(
    join(paths.bin, "gh"),
    `#!/usr/bin/env node
const { readFileSync } = require("node:fs");
const fixtures = JSON.parse(readFileSync(${JSON.stringify(join(root, "gh-fixtures.json"))}, "utf8"));
const args = process.argv.slice(2);
const endpoint = args.find(a => /^(repos|issues)\\//.test(a)) ?? "";
const key = Object.keys(fixtures).filter(k => endpoint.startsWith(k)).sort((a, b) => b.length - a.length)[0];
if (!key) { console.error("stub gh: no fixture for " + endpoint); process.exit(1); }
process.stdout.write(JSON.stringify(fixtures[key]));
`,
  );
  chmodSync(join(paths.bin, "gh"), 0o755);
}

async function freePort() {
  const server = createServer();
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
  const { port: p } = server.address();
  await new Promise((ok) => server.close(ok));
  return p;
}

function startCore() {
  child = spawn(process.execPath, ["--import", "tsx", "src/main.ts", "--host", "127.0.0.1", "--port", String(port)], {
    cwd: backendDir,
    env: {
      PATH: `${paths.bin}:${process.env.PATH}`,
      HOME: paths.home,
      FLEET_HOME: paths.home,
      FLEET_DATA_DIR: paths.data,
      FLEET_ENV_FILE: join(root, "absent.env"),
      FLEET_TOKEN: token,
      FLEET_PROVIDER: "faux",
      FLEET_DEVICE_NAME: "local-e2e",
      FLEET_START_DIRS: paths.workspace,
      TSX_DISABLE_CACHE: "1",
      LANG: "C.UTF-8",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let output = "";
  const capture = (bytes) => {
    if (output.length < 20000) output += bytes.toString("utf8");
  };
  child.stdout.on("data", capture);
  child.stderr.on("data", capture);
  child.output = () => output;
}

async function request(path, method = "GET", body) {
  const response = await fetch(`http://127.0.0.1:${port}/v1${path}`, {
    method,
    headers: {
      authorization: `Bearer ${token}`,
      ...(body === undefined ? {} : { "content-type": Buffer.isBuffer(body) ? "application/zip" : "application/json" }),
    },
    body: body === undefined ? undefined : Buffer.isBuffer(body) ? new Uint8Array(body) : JSON.stringify(body),
    signal: AbortSignal.timeout(30000),
  });
  const text = await response.text();
  if (!response.ok) throw new Error(`${method} ${path}: HTTP ${response.status}: ${text.slice(0, 600)}`);
  return text ? JSON.parse(text) : undefined;
}

async function waitUp() {
  for (let i = 0; i < 400; i++) {
    if (child.exitCode !== null) throw new Error(`core exited during startup:\n${child.output()}`);
    try {
      await request("/device");
      return;
    } catch {
      await delay(100);
    }
  }
  throw new Error(`core did not become ready:\n${child.output()}`);
}

async function stopCore() {
  if (!child || child.exitCode !== null) return;
  const current = child;
  const exited = new Promise((ok) => current.once("exit", ok));
  current.kill("SIGTERM");
  const timer = setTimeout(() => current.kill("SIGKILL"), 15000);
  await exited;
  clearTimeout(timer);
  child = undefined;
}

const runs = (agentPath) => request(`${agentPath}/docs/demo.job-runs`).then((r) => r.value?.items ?? {});

async function waitRun(agentPath, taskId, timeoutMs = 240000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const run = (await runs(agentPath))[String(taskId)];
    if (run && ["completed", "failed", "aborted"].includes(run.status)) return run;
    if (Date.now() > deadline) throw new Error(`job ${taskId} did not settle: ${JSON.stringify(run)}`);
    await delay(500);
  }
}

function buildGitFixture() {
  const run = (...args) => {
    const result = spawnSync("git", args, { cwd: paths.workspace, encoding: "utf8" });
    if (result.status !== 0) throw new Error(`git ${args.join(" ")}: ${result.stderr || result.stdout}`);
    return result.stdout.trim();
  };
  const bare = join(root, "origin.git");
  spawnSync("git", ["init", "--bare", "-b", "main", bare], { encoding: "utf8" });
  spawnSync("git", ["init", "-b", "main"], { cwd: paths.workspace, encoding: "utf8" });
  writeFileSync(join(paths.workspace, "README.md"), "# fixture workspace\n");
  run("config", "user.email", "e2e@example.invalid");
  run("config", "user.name", "local e2e");
  run("add", "-A");
  run("commit", "-m", "fixture: initial commit");
  run("remote", "add", "origin", `https://github.com/${repository}`);
  // The reported origin URL stays identical to GitHub; a git wrapper redirects transfers locally.
  writeFileSync(join(paths.bin, "git-remote-map.json"), JSON.stringify({ bare, remote: `https://github.com/${repository}` }));
  writeFileSync(
    join(paths.bin, "git"),
    [
      "#!/usr/bin/env node",
      'const { readFileSync } = require("node:fs");',
      'const { spawnSync } = require("node:child_process");',
      `const { bare, remote } = JSON.parse(readFileSync(${JSON.stringify(join(paths.bin, "git-remote-map.json"))}, "utf8"));`,
      "const args = process.argv.slice(2);",
      'const transferring = ["fetch", "push", "pull", "ls-remote"].includes(args[0]);',
      'const rewritten = transferring ? ["-c", "url.file://" + bare + ".insteadOf=" + remote, ...args] : args;',
      `const result = spawnSync(${JSON.stringify(realGit)}, rewritten, { stdio: "inherit" });`,
      "process.exit(result.status ?? 1);",
      "",
    ].join("\n"),
  );
  chmodSync(join(paths.bin, "git"), 0o755);
  const push = spawnSync(realGit, ["-c", `url.file://${bare}.insteadOf=https://github.com/${repository}`, "push", "-u", "origin", "main"], { cwd: paths.workspace, encoding: "utf8" });
  if (push.status !== 0) throw new Error(`fixture push failed: ${push.stderr}`);
  return { workspace: paths.workspace, bare };
}

let failures = 0;
const sessionCwd = gitFixture ? buildGitFixture().workspace : paths.workspace;
try {
  stubGithub();
  port = await freePort();
  startCore();
  await waitUp();
  const device = await request("/device");
  log("core up", `${device.name} on 127.0.0.1:${port} (faux model, temp data dir)`);

  const before = await request("/sessions", "POST", { name: "Before activation", cwd: sessionCwd, model: { provider: "faux", modelId: "echo" } });
  const beforeAgent = `/sessions/${before.id}/agents/1`;

  let manifest;
  if (packZip) {
    const bytes = readFileSync(resolve(packZip));
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    const installed = await request("/packs/install", "POST", bytes);
    manifest = installed;
    assert(installed.id && installed.archiveSha256 === sha256, `install returned ${installed.archiveSha256}, expected ${sha256}`);
    log("install exact sha256", `${installed.id}@${installed.version} ${sha256.slice(0, 12)}…`);
    const activated = await request(`/packs/${installed.id}/activate`, "POST", {});
    assert(activated.active === true, "activation did not report active");
    const listed = (await request("/packs")).find((p) => p.id === installed.id);
    assert(listed?.active === true, "pack is not active in the catalog");
    log("activate", `${installed.id} lifecycle=${listed.lifecycle ?? "active"}`);
    const jobs = await request(`${beforeAgent}/jobs`);
    const owned = jobs.filter((j) => j.packId === installed.id);
    assert(owned.length > 0, "activated pack contributed no jobs");
    log("job catalog", owned.map((j) => `${j.id}@v${j.version}`).join(", "));
    const after = await request("/sessions", "POST", { name: "After activation", cwd: sessionCwd, model: { provider: "faux", modelId: "echo" } });
    log("session created post-activation", after.id);
  }

  if (jobId) {
    assert(manifest, "--job requires --pack");
    const defs = await request(`${beforeAgent}/jobs`);
    const def = defs.find((j) => j.id === jobId);
    assert(def, `${jobId} is not in the catalog`);
    const input =
      jobId === "github-issue-create"
        ? { theme, repository }
        : jobId === "github-issue-implement"
          ? { issue, repository, instructions: "Fixture run: do not contact GitHub." }
          : {};
    const expectedFromFixture = jobId === "github-issue-create" ? (fixture === "receipt" ? "completed" : "failed") : "completed";
    const { taskId } = await request(`${beforeAgent}/jobs`, "POST", { job: jobId, input }, {});
    const started = Date.now();
    const run = await waitRun(beforeAgent, taskId);
    log("job settled", `${jobId} #${taskId} ${run.status} in ${Math.round((Date.now() - started) / 1000)}s`);
    for (const phase of run.phases ?? []) log("  phase", `${phase.id}: ${phase.status} — ${(phase.summary ?? "").split("\n")[0].slice(0, 90)}`);
    for (const line of (run.result ?? run.error ?? "").split("\n").slice(0, 3)) log("  outcome", line.slice(0, 140));
    // A worker is only expected when the job reached a delegated phase.
    const delegated = (run.phases ?? []).some((p) => ["investigate", "implement"].includes(p.id) && p.status === "done");
    if (delegated && run.childConversationId) {
      const childAgent = `/sessions/${before.id}/agents/${run.childConversationId}`;
      const entries = await request(`${childAgent}/entries`);
      log("  worker transcript", `${entries.items?.length ?? 0} entries in agent ${run.childConversationId}`);
    } else {
      log("  worker transcript", delegated ? "missing childConversationId" : "none (job finished before delegating)");
    }
    const expected = expectedFromFixture;
    if (run.status !== expected) failures++;
    log("  status check", run.status === expected ? `ok (${expected})` : `MISMATCH expected ${expected}`);
    if (has("debug") && run.status !== "completed") {
      const agents = await request(`/sessions/${before.id}/agents`);
      for (const agent of agents) {
        if (agent.kind === "subagent" || agent.id === run.childConversationId) {
          const entries = await request(`/sessions/${before.id}/agents/${agent.id}/entries`);
          log("  DEBUG child", `agent ${agent.id} (${agent.kind}, ownerTask ${agent.ownerTaskId ?? "-"}): ${entries.items?.length ?? 0} entries`);
          for (const entry of (entries.items ?? []).slice(-4)) {
            console.log(`      [${entry.kind}] ${JSON.stringify(entry.text ?? entry.data ?? entry).slice(0, 500)}`);
          }
        }
      }
      const parentEntries = await request(`${beforeAgent}/entries`);
      for (const entry of (parentEntries.items ?? []).slice(-6)) {
        console.log(`      parent [${entry.kind}] ${JSON.stringify(entry.text ?? entry.data ?? entry).slice(0, 700)}`);
      }
      if (delegated && !run.childConversationId) failures++;
    }
  }

  // Restart: same HOME/data, everything must come back.
  await stopCore();
  startCore();
  await waitUp();
  const restored = (await request("/sessions")).find((s) => s.id === before.id);
  assert(restored, "session lost across restart");
  log("restart", `session ${before.id.slice(0, 8)}… restored`);
  if (packZip) {
    const listed = (await request("/packs")).find((p) => p.id === manifest.id);
    assert(listed?.active === true, "pack activation lost across restart");
    const jobs = await request(`${beforeAgent}/jobs`);
    assert(jobs.some((j) => j.id === jobId || j.packId === manifest.id), "pack jobs lost across restart");
    log("restart", "pack still active, jobs still registered");
    if (jobId) {
      const run = (await runs(beforeAgent))[String(Object.keys(await runs(beforeAgent))[0])];
      log("restart", `job run record retained: ${run.status}`);
    }
    // Drain: deactivation stops new work and keeps recovery definitions.
    await request(`/packs/${manifest.id}/deactivate`, "POST", {});
    const drained = (await request("/packs")).find((p) => p.id === manifest.id);
    assert(drained?.active === false, "deactivate did not clear active");
    log("deactivate", `lifecycle=${drained.lifecycle ?? "deactivated"}`);
    await stopCore();
    startCore();
    await waitUp();
    const afterDrain = (await request("/packs")).find((p) => p.id === manifest.id);
    assert(afterDrain?.active === false, "deactivated pack came back active after restart");
    log("restart while drained", `lifecycle=${afterDrain?.lifecycle ?? "deactivated"}`);
  }
  await stopCore();
  log("shutdown", "clean exit");
} catch (error) {
  failures++;
  console.error(`\nFAILED: ${error instanceof Error ? error.message : String(error)}`);
  if (child?.output?.()) console.error(`\n--- core output ---\n${child.output().slice(-3000)}`);
} finally {
  await stopCore().catch(() => {});
  if (keep) console.log(`\nkept temp state: ${root}`);
  else rmSync(root, { recursive: true, force: true });
  console.log(failures ? `\n${failures} check(s) failed` : "\nall local e2e checks passed");
  process.exit(failures ? 1 : 0);
}
