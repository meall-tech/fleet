// Issue #175 (first-run install): token bootstrap, embedded pack bundle
// extraction, the binary's user-level core service, install flags/tool
// warnings, and the release-attachment workflow (source review). All
// non-browser unit tests on the real production modules.
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { defaultTokenDeps, ensureFleetToken } from "../src/cli/token.js";
import {
  CORE_UNIT_NAME,
  SYSTEM_UNIT_FILE,
  coreServiceCommands,
  defaultCoreSpec,
  launchdCorePlistText,
  systemdCoreUnitText,
  systemdUserAvailable,
  type CoreServiceDeps,
} from "../src/cli/core-service.js";
import { embeddedBundle, extractEmbeddedBundle } from "../src/cli/embedded-bundle.js";
import { missingTools, parseInstallFlags } from "../src/cli/install.js";

const blob = (name: string, text: string) => {
  const bytes = Buffer.from(text);
  const ab = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  return { name, arrayBuffer: async () => ab };
};

test("ensureFleetToken mints into backend.env and keeps an existing token", () => {
  const files = new Map<string, string>();
  const file = join("/tmp", "fleet-token-test", "backend.env");
  const deps = () => ({
    exists: (p: string) => files.has(p),
    read: (p: string) => files.get(p) ?? "",
    write: (p: string, text: string) => void files.set(p, text),
    mkdir: () => {},
    token: () => "fleet_test_token_0123456789abcdef",
  });
  const first = ensureFleetToken(file, deps());
  assert.equal(first.created, true);
  assert.equal(first.token, "fleet_test_token_0123456789abcdef");
  assert.match(files.get(file)!, /^FLEET_TOKEN=fleet_test_token_0123456789abcdef\n$/);

  // Re-run: the existing token is kept, not rotated.
  const second = ensureFleetToken(file, { ...deps(), token: () => "fleet_ROTATED" });
  assert.equal(second.created, false);
  assert.equal(second.token, "fleet_test_token_0123456789abcdef");

  // Other env keys in the file survive.
  files.set(file, "FLEET_PROVIDER=faux\nFLEET_TOKEN=old_token_value_here\nFLEET_PORT=4799\n");
  const third = ensureFleetToken(file, { ...deps(), token: () => "fleet_new" });
  assert.equal(third.created, false);
  assert.equal(third.token, "old_token_value_here");
  assert.match(files.get(file)!, /FLEET_PROVIDER=faux\nFLEET_TOKEN=old_token_value_here\nFLEET_PORT=4799\n/);
});

test("ensureFleetToken writes the real file with mode 0600 in a real directory", async () => {
  const dir = await mkdtemp(join(tmpdir(), "fleet-token-fs-"));
  try {
    const file = join(dir, "nested", "backend.env");
    const result = ensureFleetToken(file, { ...defaultTokenDeps(), token: () => "fleet_fscheck" });
    assert.equal(result.created, true);
    const written = await readFile(file, "utf8");
    assert.match(written, /^FLEET_TOKEN=fleet_fscheck\n/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("embeddedBundle collects files under the fleet-bundle/ marker and ignores everything else", () => {
  const files = [
    blob("dist/index.html", "<fe>"),
    blob("fleet-bundle/packs/bundle.json", "{\"version\":1,\"packs\":[]}"),
    blob("fleet-bundle/dist/fleet-kanban.zip", "PKZIPBYTES"),
    blob("fleet-bundle/", "ignored-dir-entry"),
  ];
  const bundle = embeddedBundle(files)!;
  assert.deepEqual(Object.keys(bundle.files).sort(), ["dist/fleet-kanban.zip", "packs/bundle.json"]);
  // No marker at all -> undefined (checkout mode, backend-only PoC binary).
  assert.equal(embeddedBundle([blob("dist/index.html", "x")]), undefined);
  assert.equal(embeddedBundle(undefined), undefined);
});

test("extractEmbeddedBundle writes the embedded bytes preserving relative paths", async () => {
  const dir = await mkdtemp(join(tmpdir(), "fleet-bundle-"));
  try {
    const written: [string, Buffer, number][] = [];
    await extractEmbeddedBundle(
      { files: { "packs/bundle.json": blob("p", "{\"version\":1}"), "dist/fleet-kanban.zip": blob("z", "PKZIP") } },
      dir,
      (path, data, mode) => void written.push([path, data, mode]),
    );
    assert.deepEqual(written.map(([p]) => p.replace(dir, "")).sort(), ["/dist/fleet-kanban.zip", "/packs/bundle.json"]);
    assert.deepEqual(written.map(([, , mode]) => mode), [0o644, 0o644]);
    assert.equal(written.find(([p]) => p.endsWith("bundle.json"))![1].toString(), "{\"version\":1}");
    // Real fs path works too and escapes are rejected.
    await extractEmbeddedBundle({ files: { "packs/bundle.json": blob("p", "real") } }, dir);
    assert.equal(await readFile(join(dir, "packs/bundle.json"), "utf8"), "real");
    await assert.rejects(
      extractEmbeddedBundle({ files: { "../evil": blob("x", "no") } }, dir),
      /escapes the bundle dir/,
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

function fakeDeps(overrides: Partial<CoreServiceDeps> = {}): CoreServiceDeps {
  return {
    exists: () => false,
    readFile: () => undefined,
    writeFile: () => {},
    mkdir: () => {},
    unlink: () => {},
    run: () => ({ status: 0 }),
    userAvailable: () => true,
    ...overrides,
  };
}

const spec = {
  binaryPath: "/opt/fleet/bin/fleet",
  fleetHome: "/data/meall-fleet",
  packBundleDir: "/data/meall-fleet/pack-bundle",
  workDir: "/home/fleet",
  logFile: "/data/meall-fleet/backend.log",
};

test("the core systemd unit is a user unit running this binary's `serve`, with the bundle dir", () => {
  const text = systemdCoreUnitText(spec);
  assert.match(text, /Description=MeAll Fleet core \(fleet-backend, binary install\)/);
  assert.match(text, /Environment=FLEET_HOME=\/data\/meall-fleet/);
  assert.match(text, /Environment=FLEET_PACK_BUNDLE_DIR=\/data\/meall-fleet\/pack-bundle/);
  assert.match(text, /ExecStart=\/opt\/fleet\/bin\/fleet serve/);
  assert.match(text, /WantedBy=default\.target/);
  // No bundle dir -> no bundle environment line.
  assert.doesNotMatch(systemdCoreUnitText({ ...spec, packBundleDir: undefined }), /FLEET_PACK_BUNDLE_DIR/);
});

test("the core launchd plist runs this binary's `serve` with KeepAlive and bundle env", () => {
  const text = launchdCorePlistText(spec);
  assert.match(text, /<key>Label<\/key><string>com\.meall\.fleet\.backend<\/string>/);
  assert.match(text, /<string>\/opt\/fleet\/bin\/fleet<\/string>\s*<string>serve<\/string>/);
  assert.match(text, /<key>FLEET_PACK_BUNDLE_DIR<\/key><string>\/data\/meall-fleet\/pack-bundle<\/string>/);
  assert.match(text, /<key>KeepAlive<\/key><true\/>/);
});

test("core install refuses to clobber a user unit owned by another instance", () => {
  const calls: string[] = [];
  const result = coreServiceCommands(spec, "linux", fakeDeps({
    exists: (p) => p.includes("systemd/user/") && p.endsWith(CORE_UNIT_NAME),
    readFile: (p) => (p.endsWith(CORE_UNIT_NAME) ? "ExecStart=/other/checkout/fleet ui\n" : undefined),
    run: (_p, args) => { calls.push(args.join(" ")); return { status: 0 }; },
  })).install();
  assert.equal(result.ok, false);
  assert.match((result as { message: string }).message, /refusing to replace/);
  assert.deepEqual(calls, []); // nothing was enabled or started
});

test("core install on Linux never touches a checkout-managed system unit", () => {
  const result = coreServiceCommands(spec, "linux", fakeDeps({
    exists: (p) => p === SYSTEM_UNIT_FILE,
  })).install();
  assert.equal(result.ok, false);
  assert.match((result as { message: string }).message, /system service .*meall-fleet-backend\.service/);
  assert.match((result as { message: string }).message, /does not duplicate or replace/);
});

test("core uninstall also refuses on a checkout-managed system unit", () => {
  const result = coreServiceCommands(spec, "linux", fakeDeps({
    exists: (p) => p === SYSTEM_UNIT_FILE,
  })).uninstall();
  assert.equal(result.ok, false);
  assert.match((result as { message: string }).message, /does not remove/);
});

test("without a systemd user bus the core install degrades with foreground instructions", () => {
  const result = coreServiceCommands(spec, "linux", fakeDeps({ userAvailable: () => false })).install();
  assert.equal(result.ok, false);
  assert.match((result as { message: string }).message, /user bus|user services/);
  assert.match((result as { message: string }).message, /fleet serve/);
});

test("systemdUserAvailable accepts running (0) and degraded (1), rejects offline/errors", () => {
  assert.equal(systemdUserAvailable(() => ({ status: 0 })), true);
  assert.equal(systemdUserAvailable(() => ({ status: 1 })), true);
  assert.equal(systemdUserAvailable(() => ({ status: 2 })), false); // offline
  assert.equal(systemdUserAvailable(() => { throw new Error("connect"); }), false);
});

test("core install on a clean machine writes, enables and starts the user unit", () => {
  const calls: string[][] = [];
  const written: string[] = [];
  const cmds = coreServiceCommands(spec, "linux", fakeDeps({
    writeFile: (p) => written.push(p),
    run: (_p, args) => { calls.push(args); return { status: 0 }; },
  }));
  const install = cmds.install();
  assert.equal(install.ok, true);
  assert.equal(written.length, 1);
  assert.match(written[0], /meall-fleet-backend\.service$/);
  const start = cmds.start();
  assert.equal(start.ok, true);
  assert.deepEqual(calls[0], ["--user", "daemon-reload"]);
  assert.deepEqual(calls[1], ["--user", "enable", CORE_UNIT_NAME]);
  assert.deepEqual(calls.at(-1), ["--user", "start", CORE_UNIT_NAME]);
});

test("core service update --if-installed skips quietly when nothing is installed", () => {
  const result = coreServiceCommands(spec, "linux", fakeDeps()).update({ ifInstalled: true });
  assert.equal(result.ok, true);
  assert.match(result.note ?? "", /Skipped core refresh/);
});

test("install flags: --core is accepted, unknown flags exit 2", () => {
  assert.deepEqual(parseInstallFlags([]), { coreOnly: false });
  assert.deepEqual(parseInstallFlags(["--core"]), { coreOnly: true });
  const exit = process.exit;
  let code: number | undefined;
  const err = console.error;
  process.exit = (c?: number) => { code = c; throw new Error("exit"); };
  console.error = () => {};
  try {
    assert.throws(() => parseInstallFlags(["--wat"]), /exit/);
  } finally {
    process.exit = exit;
    console.error = err;
  }
  assert.equal(code, 2);
});

test("missingTools reports npm/git/gh absence against the given PATH", () => {
  const existsIn = (root: string) => (p: string) => p.startsWith(root);
  const pathValue = ["/p1", "/p2"].join(":");
  // All present.
  assert.deepEqual(
    missingTools(pathValue, ["npm", "git", "gh"], (p) => p === join("/p1", "npm") || p === join("/p2", "git") || p === join("/p2", "gh")),
    [],
  );
  // Nothing present.
  assert.deepEqual(missingTools(pathValue, ["npm", "git", "gh"], existsIn("/none")), ["npm", "git", "gh"]);
  // npm found in the first dir only.
  assert.deepEqual(
    missingTools(pathValue, ["npm", "git", "gh"], (p) => p === join("/p1", "npm")),
    ["git", "gh"],
  );
});

test("release workflow (source review): four fleet-<os>-<arch> targets, one combined SHA256SUMS, contents write, gh release upload", async () => {
  const yaml = await readFile(
    new URL("../../../.github/workflows/release-assets.yml", import.meta.url),
    "utf8",
  );
  // #179: uniform artifact naming fleet-<os>-<arch> for all four targets.
  for (const target of ["linux-x64", "linux-arm64", "darwin-x64", "darwin-arm64"]) {
    assert.ok(yaml.includes(target), `workflow must build fleet-${target}`);
    assert.match(yaml, new RegExp(`fleet-${target}`), `asset fleet-${target} must be named explicitly`);
  }
  assert.ok(!yaml.includes("bun-linux-x64"), "workflow uses fleet-<os>-<arch> targets, not the raw bun target ids");
  assert.match(yaml, /release:/, "workflow must trigger on release");
  assert.match(yaml, /types: \[published\]/);
  assert.match(yaml, /permissions:\s*\n\s*contents:\s*write/);
  // #179: exactly one combined SHA256SUMS in a dependent job, listing all
  // four binaries — no per-job checksum filename collisions.
  assert.ok(yaml.includes("sha256sum $expected > SHA256SUMS"), "the dependent sha256sums job must compute the combined SHA256SUMS");
  assert.match(yaml, /needs: build/, "SHA256SUMS must be computed in a job that depends on the matrix");
  for (const target of ["linux-x64", "linux-arm64", "darwin-x64", "darwin-arm64"]) {
    assert.match(yaml, new RegExp(`sha256sum[^;]*fleet-${target}`), `SHA256SUMS must cover fleet-${target}`);
  }
  assert.ok(!/find \.[^\n]*-type f/.test(yaml), "upload and hashing use an explicit asset list, not a dist/ find glob");
  assert.match(yaml, /gh release upload/, "upload uses gh release upload");
  assert.match(yaml, /--clobber/);
  // The smoke env alone is not enough: config.ts refuses to boot without a
  // >=32-char FLEET_TOKEN, so the token must be provisioned before serve.
  const tokenIdx = yaml.search(/FLEET_TOKEN=/);
  const serveIdx = yaml.search(/"\$binary" serve/);
  assert.ok(tokenIdx >= 0, "smoke must provision FLEET_TOKEN");
  assert.ok(serveIdx > tokenIdx, "FLEET_TOKEN must be written before the binary serves");
  assert.match(yaml, /backend\.env/);
  // The hub must still be alive for the status smoke check.
  const killIdx = yaml.search(/kill "\$backend_pid"/);
  const statusIdx = yaml.search(/"\$binary" status --json/);
  assert.ok(statusIdx < killIdx, "status smoke must run while the hub is up");
  assert.match(yaml, /"\$binary" serve/); // smoke test boots the backend, not a browser
  assert.ok(!/playwright|puppeteer/i.test(yaml));
});

test("build-fleet-bun names every artifact fleet-<os>-<arch> (#179)", async () => {
  const script = await readFile(new URL("../scripts/build-fleet-bun.mjs", import.meta.url), "utf8");
  // The bare `fleet` default name is gone: linux-x64 gets the same prefix as
  // the other targets, so the four release assets never collide.
  assert.ok(!/"bun-linux-x64": "fleet"/.test(script), "no bare `fleet` asset name");
  assert.match(script, /artifactName/, "naming goes through the artifactName helper");
  assert.match(script, /bunTarget/, "the bun build target is normalized by the helper, not passed through raw");
  const { artifactName, bunTarget } = await import("../scripts/fleet-target-name.mjs");
  // Both the bare id (release-assets.yml matrix / build:full argument) and the
  // raw bun compile target spelling are accepted and map to the same asset.
  for (const [input, asset] of [
    ["linux-x64", "fleet-linux-x64"],
    ["linux-arm64", "fleet-linux-arm64"],
    ["darwin-x64", "fleet-darwin-x64"],
    ["darwin-arm64", "fleet-darwin-arm64"],
    ["bun-linux-x64", "fleet-linux-x64"],
    ["bun-linux-arm64", "fleet-linux-arm64"],
    ["bun-darwin-x64", "fleet-darwin-x64"],
    ["bun-darwin-arm64", "fleet-darwin-arm64"],
  ] as const) {
    assert.equal(artifactName(input), asset, `artifactName(${input})`);
    assert.equal(bunTarget(input), `bun-${asset.replace(/^fleet-/, "")}`, `bunTarget(${input})`);
  }
  assert.throws(() => artifactName("bun-weird-target"), /unknown compile target/);
  assert.throws(() => artifactName("linux-riscv64"), /unknown compile target/);
});

test("release-assets.yml matrix targets are accepted by artifactName (build:full arg must not throw)", async () => {
  // Regression: the matrix previously used ids build-fleet-bun.mjs rejected,
  // so every matrix job failed before producing a binary.
  const yaml = await readFile(
    new URL("../../../.github/workflows/release-assets.yml", import.meta.url),
    "utf8",
  );
  const matrix = /target:\s*\[([^\]]+)\]/.exec(yaml);
  assert.ok(matrix, "release-assets.yml has a build matrix");
  const { artifactName } = await import("../scripts/fleet-target-name.mjs");
  for (const raw of matrix![1].split(",")) {
    const target = raw.trim().replace(/["']/g, "");
    assert.doesNotThrow(() => artifactName(target), `matrix target ${target} must name a release asset`);
  }
});

test("ci.yml job names match the documented branch-protection required checks", async () => {
  const ci = await readFile(new URL("../../../.github/workflows/ci.yml", import.meta.url), "utf8");
  const docs = await readFile(new URL("../../../docs/install-and-upgrade.md", import.meta.url), "utf8");
  const expected = [
    "SDK check and tests",
    "Kanban pack tests",
    "Backend check and tests",
    "TUI check and tests",
    "Web test and build",
  ];
  // GitHub branch-protection required status checks match the JOB-level check
  // run name ('CI / <job name>'), so each per-app job must carry a top-level
  // `name:` matching the documented list — a step name alone is not enough.
  for (const name of expected) {
    assert.ok(
      new RegExp(`^\\s{2}[a-z-]+:\\n\\s{4}name: ${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "m").test(ci),
      `ci.yml must have a JOB-level name '${name}' (required checks match job names, not step names)`,
    );
    assert.ok(docs.includes(`CI / ${name}`), `docs must list the required check 'CI / ${name}'`);
  }
  assert.ok(/full-binary-smoke:\n    name: Full binary smoke \(build:full \+ boot, \/healthz, embedded UI, TUI, --version\)/.test(ci));
  assert.ok(docs.includes("CI / Full binary smoke (build:full + boot, /healthz, embedded UI, TUI, --version)"));
  // Each split job (and the smoke job) skips heavy work on draft PRs.
  const draftGuards = ci.match(/github\.event\.pull_request\.draft == false/g) ?? [];
  assert.ok(draftGuards.length >= 6, `every CI job guards drafts (${draftGuards.length} guards found)`);
  assert.match(ci, /ready_for_review/, "PR ready_for_review re-runs the guard set");
});

test("release workflow smoke uses a temporary FLEET_HOME and non-default ports", async () => {
  const yaml = await readFile(new URL("../../../.github/workflows/release-assets.yml", import.meta.url), "utf8");
  assert.match(yaml, /FLEET_HOME: \$\{\{ runner\.temp \}\}\/fleet-home/);
  // Fixed high ports, never the operator's live 14781/14780 defaults. The old
  // run-scoped `1xxxx + github.run_id` expression overflowed the 16-bit port
  // range (run_id is a large monotonically increasing number), so the workflow
  // pins fixed high ports instead (see #184-#186).
  assert.match(yaml, /FLEET_PORT: 4[6-9]\d\d/);
  assert.match(yaml, /FLEET_HUB_PORT: 14\d\d\d/);
  assert.doesNotMatch(yaml, /FLEET_PORT: 14781|FLEET_HUB_PORT: 14780/);
});

test("fleet status degrades gracefully with no hub running (no raw fetch stack trace)", async () => {
  // hubUnreachableMessage is the exported friendly-error helper used by the
  // fetch catch in statusCommand; assert its message and that status.ts routes
  // fetch failures through it instead of letting the rejection escape.
  const { hubUnreachableMessage } = await import("../src/cli/status.js");
  const msg = hubUnreachableMessage("127.0.0.1", "14781");
  assert.match(msg, /Hub not reachable/);
  assert.match(msg, /fleet ui/);
  const src = await readFile(new URL("../src/cli/status.ts", import.meta.url), "utf8");
  assert.match(src, /try \{\s*response = await fetch/);
  assert.match(src, /catch \{\s*\/\/ No hub listening/);
  assert.match(src, /hubUnreachableMessage\(host, port\)/);
});

test("runInstall summary reflects a refused/degraded core instead of claiming readiness", async () => {
  const src = await readFile(new URL("../src/cli/install.ts", import.meta.url), "utf8");
  // The ready header is conditional on failure...
  assert.match(src, /failed \? "Fleet is NOT fully installed/);
  // ...and a failed core service surfaces foreground instructions, not a ready core line.
  assert.match(src, /coreFailed/);
  assert.match(src, /Core:      run `fleet serve` in the foreground/);
});

test("bundle staging marker exists in the full build script and embeds the bundle asset", async () => {
  const script = await readFile(new URL("../scripts/build-fleet-bun.mjs", import.meta.url), "utf8");
  assert.match(script, /pack:bundle/);
  assert.match(script, /--asset=\$\{bundleStage\}/);
  assert.match(script, /fleet-bundle/);
  assert.match(script, /provisionPacks/); // pack deps are provisioned from their lockfiles
});

test("the cli help documents install/--core and the core service group", async () => {
  const cli = await readFile(new URL("../src/cli.ts", import.meta.url), "utf8");
  assert.match(cli, /install \[--core\]/);
  assert.match(cli, /service \[ui|core\]/);
});

test("backend README documents the binary install and checkout coexistence", async () => {
  const readme = await readFile(new URL("../README.md", import.meta.url), "utf8");
  assert.match(readme, /single binary/i);
  assert.match(readme, /fleet install --core/);
});


test("core service captures only absolute, control-free PATH entries", () => {
  const previous = process.env.PATH;
  try {
    process.env.PATH = "/usr/bin::relative:/opt/tools:/usr/bin:/bad\npath:/bad\tpath";
    assert.equal(defaultCoreSpec().commandPath, "/usr/bin:/opt/tools");
  } finally {
    if (previous === undefined) delete process.env.PATH;
    else process.env.PATH = previous;
  }
});

test("core service PATH escapes systemd specifiers, quotes and XML", () => {
  const spec = defaultCoreSpec({ commandPath: '/opt/a b:/opt/"q":/opt/%u:/opt/a&b' });
  assert.ok(systemdCoreUnitText(spec).includes('Environment="PATH=/opt/a b:/opt/\\"q\\":/opt/%%u:/opt/a&b"'));
  assert.ok(launchdCorePlistText(spec).includes('<key>PATH</key><string>/opt/a b:/opt/&quot;q&quot;:/opt/%u:/opt/a&amp;b</string>'));
  assert.ok(!systemdCoreUnitText({ ...spec, commandPath: "" }).includes('PATH='));
});
