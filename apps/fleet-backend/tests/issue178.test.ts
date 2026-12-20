// Issue #178: the binary's service labels differ from the rollout-deployed
// macOS labels (meall-fleet-ui vs com.meall.fleet.ui), so the per-file
// refuse-to-clobber guard never fired and a second hub agent could be created
// next to a live one. These tests pin the widened guard: scan the user agent
// directories for ANY other fleet-named service of the same kind whose program
// points at a Fleet program (a fleet binary or a checkout's src/main.ts) and
// refuse, naming the found agent; plus the hub-port backstop.
import assert from "node:assert/strict";
import test from "node:test";
import { join } from "node:path";
import {
  findForeignFleetAgent,
  foreignHubPort,
  isFleetBinaryPath,
  plistLabel,
  programArgumentsText,
  serviceKind,
} from "../src/cli/fleet-agent-scan.js";
import { LAUNCHD_DIR, defaultHubGuardDeps, probePortInUse, serviceCommands, launchdPlistText, systemdUnitText, type HubGuardDeps, type UiServiceSpec } from "../src/cli/service.js";
import { coreServiceCommands, userUnitDir, type CoreServiceDeps } from "../src/cli/core-service.js";

const spec: UiServiceSpec = {
  binaryPath: "/opt/fleet/bin/fleet",
  fleetHome: "/data/meall-fleet",
  hubHost: "127.0.0.1",
  hubPort: 14781,
  workDir: "/home/fleet",
  logFile: "/data/meall-fleet/ui.log",
};

const coreSpec = {
  binaryPath: "/opt/fleet/bin/fleet",
  fleetHome: "/data/meall-fleet",
  packBundleDir: "/data/meall-fleet/pack-bundle",
  workDir: "/home/fleet",
  logFile: "/data/meall-fleet/backend.log",
};

/** A rollout-style macOS hub plist under a DIFFERENT label than the binary's. */
const rolloutHubPlist = (target: string) => `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0">
<dict>
  <key>Label</key><string>com.meall.fleet.ui</string>
  <key>ProgramArguments</key>
  <array>
    <string>${target}</string>
    <string>ui</string>
  </array>
  <key>EnvironmentVariables</key>
  <dict>
    <key>FLEET_HUB_PORT</key><string>14781</string>
  </dict>
  <key>KeepAlive</key><true/>
</dict>
</plist>
`;

const rolloutCorePlist = (target: string) => rolloutHubPlist(target).replace("com.meall.fleet.ui", "com.meall.fleet.backend").replace("<string>ui</string>", "<string>serve</string>").replace("FLEET_HUB_PORT", "FLEET_PACK_BUNDLE_DIR");

// Use the module-computed real agent dirs so fakes match what the guards scan.
const UNIT_DIR = userUnitDir();

test("serviceKind classifies rollout-style plists from label and content", () => {
  assert.equal(plistLabel(rolloutHubPlist("/x/fleet")), "com.meall.fleet.ui");
  assert.equal(serviceKind(rolloutHubPlist("/x/fleet")), "hub");
  assert.equal(serviceKind(rolloutCorePlist("/x/fleet")), "core");
  assert.equal(serviceKind(launchdPlistText(spec)), "hub");
  assert.equal(serviceKind(systemdUnitText({ ...spec, binaryPath: "/x/fleet" })), "hub");
  assert.equal(serviceKind("garbage"), "unknown");
  assert.match(programArgumentsText(rolloutHubPlist("/x/fleet")), /\<string\>\/x\/fleet\<\/string\>/);
  assert.equal(isFleetBinaryPath("/Applications/fleet.app/fleet"), true);
  assert.equal(isFleetBinaryPath("/usr/local/bin/node"), false);
});

test("the scan finds a rollout-style foreign hub agent under a different label", () => {
  const found = findForeignFleetAgent({
    kind: "hub",
    binaryPath: spec.binaryPath,
    dirs: [LAUNCHD_DIR],
    ownFiles: [join(LAUNCHD_DIR, "meall-fleet-ui.plist")],
    list: (dir) => (dir === LAUNCHD_DIR ? ["com.meall.fleet.ui.plist", "meall-fleet-ui.plist", "com.spotify.dameon.plist"] : []),
    read: (file) => (file.endsWith("com.meall.fleet.ui.plist") ? rolloutHubPlist("/usr/local/fleet-rollout/fleet") : undefined),
  });
  assert.ok(found);
  assert.equal(found.label, "com.meall.fleet.ui");
  assert.equal(found.target, "/usr/local/fleet-rollout/fleet");
});

test("the scan skips our own file, same-binary agents, other kinds and non-fleet names", () => {
  const files = ["meall-fleet-ui.plist", "com.meall.fleet.backend.plist", "com.meall.fleet.ui.plist", "collie.service", "mytool.service"];
  const read = (file: string): string | undefined => {
    if (file.endsWith("meall-fleet-ui.plist")) return launchdPlistText(spec); // own file
    if (file.endsWith("com.meall.fleet.backend.plist")) return rolloutCorePlist(spec.binaryPath); // same binary
    if (file.endsWith("com.meall.fleet.ui.plist")) return rolloutCorePlist("/usr/local/fleet-rollout/fleet"); // other kind, foreign target
    if (file.endsWith("collie.service")) return "ExecStart=/usr/bin/collie --dir /opt/fleet-things\n"; // fleet-ish path but not fleet-named
    if (file.endsWith("mytool.service")) return "ExecStart=/usr/bin/node /srv/apps/mytool/src/main.ts\n"; // main.ts but no fleet
    return undefined;
  };
  const found = findForeignFleetAgent({
    kind: "hub",
    binaryPath: spec.binaryPath,
    dirs: [UNIT_DIR],
    ownFiles: [join(UNIT_DIR, "meall-fleet-ui.service")],
    list: (dir) => (dir === UNIT_DIR ? files : []),
    read,
  });
  // com.meall.fleet.ui is core-kind here → skipped for a hub install; nothing
  // else qualifies.
  assert.equal(found, undefined);
});

test("a foreign hub on a different port is not a conflict (isolated instance)", () => {
  const found = findForeignFleetAgent({
    kind: "hub",
    binaryPath: spec.binaryPath,
    hubPort: 18781, // foreign agent below uses 14781
    dirs: [UNIT_DIR],
    ownFiles: [],
    list: () => ["com.meall.fleet.ui.plist"],
    read: () => rolloutHubPlist("/usr/local/fleet-rollout/fleet"),
  });
  assert.equal(found, undefined);
  // Same port → refused, plist and systemd env forms both parsed.
  assert.equal(foreignHubPort(rolloutHubPlist("/x/fleet")), "14781");
  assert.equal(foreignHubPort("Environment=FLEET_HUB_PORT=15000\n"), "15000");
  assert.equal(foreignHubPort("no port mentioned"), "14781");
  assert.ok(findForeignFleetAgent({
    kind: "hub",
    binaryPath: spec.binaryPath,
    hubPort: 14781,
    dirs: [UNIT_DIR],
    ownFiles: [],
    list: () => ["com.meall.fleet.ui.plist"],
    read: () => rolloutHubPlist("/usr/local/fleet-rollout/fleet"),
  }));
});

test("a differently named foreign HUB agent running a checkout's src/main.ts is refused", () => {
  const text = `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
  <key>Label</key><string>com.meall.fleet.ui</string>
  <key>ProgramArguments</key>
  <array>
    <string>/usr/local/bin/node</string>
    <string>/Users/fleet/Repositories/meall-tech/apps/fleet-backend/src/main.ts</string>
  </array>
</dict></plist>
`;
  const found = findForeignFleetAgent({
    kind: "hub",
    binaryPath: spec.binaryPath,
    dirs: [LAUNCHD_DIR],
    ownFiles: [],
    list: () => ["com.meall.fleet.ui.plist"],
    read: () => text,
  });
  assert.ok(found);
  assert.equal(found.target, "/usr/local/bin/node");
});

test("unknown-kind agents are only refused when their program is a fleet binary", () => {
  const mysteryFleetBinary = "ExecStart=/usr/local/bin/fleet-worker\n";
  const mysteryOther = "ExecStart=/usr/bin/python3 /srv/fleet-metrics/collect.py\n";
  const scan = (read: (f: string) => string | undefined) =>
    findForeignFleetAgent({
      kind: "core",
      binaryPath: spec.binaryPath,
      dirs: [UNIT_DIR],
      ownFiles: [],
      list: () => ["fleet-worker.service"],
      read,
    });
  assert.ok(scan(() => mysteryFleetBinary));
  assert.equal(scan(() => mysteryOther), undefined);
});

function fakeCoreDeps(overrides: Partial<CoreServiceDeps> & { unitDirFiles?: string[]; unitTexts?: Record<string, string> } = {}): CoreServiceDeps {
  const dir = UNIT_DIR;
  return {
    exists: () => false,
    readFile: (p) => overrides.unitTexts?.[p],
    writeFile: () => {},
    mkdir: () => {},
    unlink: () => {},
    run: () => ({ status: 0 }),
    userAvailable: () => true,
    list: (d) => (d === dir ? (overrides.unitDirFiles ?? []) : []),
    ...overrides,
  };
}

test("core install refuses when another fleet core agent exists under a different label", () => {
  const foreignFile = join(UNIT_DIR, "com.meall.fleet.backend.other.plist");
  const result = coreServiceCommands(coreSpec, "linux", fakeCoreDeps({
    unitDirFiles: ["com.meall.fleet.backend.other.plist"],
    unitTexts: { [foreignFile]: rolloutCorePlist("/usr/local/fleet-rollout/fleet") },
  })).install();
  assert.equal(result.ok, false);
  assert.match((result as { message: string }).message, /com\.meall\.fleet\.backend\.other/);
  assert.match((result as { message: string }).message, /fleet-rollout/);
  assert.match((result as { message: string }).message, /Refusing to install a second core/);
});

test("core install proceeds when the only other agents are of another kind", () => {
  const calls: string[][] = [];
  const written: string[] = [];
  const foreignFile = join(UNIT_DIR, "com.meall.fleet.ui.plist");
  const result = coreServiceCommands(coreSpec, "linux", fakeCoreDeps({
    unitDirFiles: ["com.meall.fleet.ui.plist"],
    unitTexts: { [foreignFile]: rolloutHubPlist("/usr/local/fleet-rollout/fleet") },
    writeFile: (p) => written.push(p),
    run: (_p, args) => { calls.push(args); return { status: 0 }; },
  })).install();
  assert.equal(result.ok, true);
  assert.equal(written.length, 1);
  assert.match(written[0], /meall-fleet-backend\.service$/);
});

test("core scan is disabled without injected list deps (existing tests keep old behaviour)", () => {
  const result = coreServiceCommands(coreSpec, "linux", {
    exists: () => false,
    readFile: () => undefined,
    writeFile: () => {},
    mkdir: () => {},
    unlink: () => {},
    run: () => ({ status: 0 }),
    userAvailable: () => true,
  }).install();
  assert.equal(result.ok, true);
});

function withExit(fn: () => void): { code: number } {
  const originalExit = process.exit;
  let code = 0;
  process.exit = ((c: number) => {
    code = c ?? 0;
    throw new Error(`exit:${code}`);
  }) as typeof process.exit;
  try {
    fn();
    throw new Error("expected process.exit to be called");
  } catch (error) {
    if (!(error instanceof Error) || !error.message.startsWith("exit:")) throw error;
  } finally {
    process.exit = originalExit;
  }
  return { code };
}

/** Run an async guarded command capturing process.exit like withExit. */
async function withExitAsync(fn: () => Promise<void>): Promise<{ code: number }> {
  const originalExit = process.exit;
  let code = 0;
  let error: unknown;
  process.exit = ((c: number) => {
    code = c ?? 0;
    error = new Error(`exit:${code}`);
    throw error;
  }) as typeof process.exit;
  try {
    await fn();
    throw new Error("expected process.exit to be called");
  } catch (caught) {
    if (!(caught instanceof Error) || !caught.message.startsWith("exit:")) throw caught;
  } finally {
    process.exit = originalExit;
  }
  return { code };
}

function guardDeps(overrides: Partial<HubGuardDeps> & { dirFiles?: string[]; texts?: Record<string, string> } = {}): HubGuardDeps {
  return {
    list: (dir) => (dir === LAUNCHD_DIR ? (overrides.dirFiles ?? []) : []),
    read: (file) => overrides.texts?.[file],
    portInUse: () => false,
    ...overrides,
  };
}

test("darwin hub install refuses a rollout-style foreign hub agent (the ksmbp scenario)", async () => {
  const foreignFile = join(LAUNCHD_DIR, "com.meall.fleet.ui.plist");
  const commands = serviceCommands(spec, "darwin", () => undefined, guardDeps({
    dirFiles: ["com.meall.fleet.ui.plist"],
    texts: { [foreignFile]: rolloutHubPlist("/usr/local/fleet-rollout/fleet") },
  }));
  const { code } = await withExitAsync(() => commands.install() as unknown as Promise<void>);
  assert.equal(code, 1);
  // update refuses too
  const { code: code2 } = await withExitAsync(() => commands.update() as unknown as Promise<void>);
  assert.equal(code2, 1);
});

test("darwin hub install proceeds when no foreign fleet agent exists", async () => {
  const commands = serviceCommands(spec, "darwin", () => undefined, guardDeps({ dirFiles: [] }));
  // launchctl is not stubbed here; just verify the guard passed by letting it
  // fail later at launchctl (exit 127) — instead assert via a spy on writeUnit
  // side effects: the plist file write uses the real fs path, so only check
  // that process.exit was NOT called by the guard (error message mismatch).
  const originalExit = process.exit;
  let guardRefused = false;
  process.exit = (c?: number) => {
    guardRefused = true;
    throw new Error(`exit:${c}`);
  };
  try {
    await commands.install().catch(() => {});
  } finally {
    process.exit = originalExit;
  }
  assert.equal(guardRefused, false);
});

test("hub install port backstop: refuses when the hub port is already served", async () => {
  const commands = serviceCommands(spec, "linux", () => undefined, guardDeps({
    dirFiles: [],
    portInUse: () => true,
  }));
  const { code } = await withExitAsync(() => commands.install() as unknown as Promise<void>);
  assert.equal(code, 1);
});

test("hub install with a compatible own service does not hit the port backstop", async () => {
  // Own unit installed pointing at this binary → idempotent rewrite, no probe.
  const ownFile = join(UNIT_DIR, "meall-fleet-ui.service");
  const commands = serviceCommands(spec, "linux", (p) => (p === ownFile ? systemdUnitText(spec) : undefined), guardDeps({
    dirFiles: ["meall-fleet-ui.service"],
    texts: { [ownFile]: systemdUnitText(spec) },
    portInUse: () => {
      throw new Error("port probe must not run for a compatible own install");
    },
  }));
  const originalExit = process.exit;
  let refused = false;
  process.exit = () => {
    refused = true;
    throw new Error("exit");
  };
  try {
    await (commands.install() as unknown as Promise<void>).catch(() => {});
  } finally {
    process.exit = originalExit;
  }
  assert.equal(refused, false);
});

test("defaultHubGuardDeps wires the real scanner and a working port probe", async () => {
  const deps = defaultHubGuardDeps();
  assert.equal(deps.list("/nonexistent-fleet-guard-dir-xyz").length, 0);
  assert.equal(deps.read("/nonexistent-fleet-guard-file-xyz"), undefined);
  // Nothing listens on a port in the dynamic/private range we probe here.
  const inUse = await deps.portInUse("127.0.0.1", 1);
  assert.equal(inUse, false);
});

test("probePortInUse reports false for a closed port and true for a listening one", async () => {
  assert.equal(await probePortInUse("127.0.0.1", 1, 250), false);
  const net = await import("node:net");
  const server = net.createServer();
  await new Promise<void>((resolveListen) => server.listen(0, "127.0.0.1", resolveListen));
  const port = (server.address() as { port: number }).port;
  try {
    assert.equal(await probePortInUse("127.0.0.1", port, 750), true);
  } finally {
    server.close();
  }
});
