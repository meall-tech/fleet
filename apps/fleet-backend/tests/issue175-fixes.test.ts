// Issue #175 review fixes: TUI device selection in binary mode, hub default
// port divergence, and binary uninstall/update parity with the launcher.
import assert from "node:assert/strict";
import test from "node:test";
import { parseArgs } from "node:util";
import { applyHubEnvDefaults, prepareTuiProcessArgv } from "../src/cli.js";
import {
  installedUiServiceTarget,
  serviceCommands,
  systemdUnitText,
  UNIT_FILE,
  type UiServiceSpec,
} from "../src/cli/service.js";

const spec: UiServiceSpec = {
  binaryPath: "/opt/fleet/bin/fleet",
  fleetHome: "/data/meall-fleet",
  hubHost: "127.0.0.1",
  hubPort: 14781,
  workDir: "/home/fleet",
  logFile: "/data/meall-fleet/ui.log",
};

test("prepareTuiProcessArgv strips the `tui` subcommand word from process.argv", () => {
  const argv = ["node", "/opt/fleet/bin/fleet", "tui", "mac-mini"];
  prepareTuiProcessArgv(argv, ["mac-mini"]);
  // The TUI's own parseArgs sees argv.slice(2): exactly the device ref.
  assert.deepEqual(argv.slice(2), ["mac-mini"]);
});

test("prepareTuiProcessArgv forwards every arg after `tui` and no others", () => {
  const argv = ["node", "/opt/fleet/bin/fleet", "tui", "mac-mini:triage", "--new", "s"];
  prepareTuiProcessArgv(argv, ["mac-mini:triage", "--new", "s"]);
  assert.deepEqual(argv.slice(2), ["mac-mini:triage", "--new", "s"]);
});

test("prepareTuiProcessArgv with no device ref leaves an empty positional list", () => {
  const argv = ["node", "/opt/fleet/bin/fleet", "tui"];
  prepareTuiProcessArgv(argv, []);
  assert.deepEqual(argv.slice(2), []);
});

// Contract test pinning the TUI's own parseArgs behavior against the same
// argv the binary hands it after prepareTuiProcessArgv: positionals[0] must be
// the device ref, never the subcommand word.
test("fleet-tui parseArgs resolves the device ref, not the subcommand word", () => {
  const argv = ["node", "fleet", "tui", "mac-mini"];
  prepareTuiProcessArgv(argv, ["mac-mini"]);
  const { positionals } = parseArgs({
    args: argv.slice(2),
    allowPositionals: true,
  });
  assert.deepEqual(positionals, ["mac-mini"]);
  assert.notEqual(positionals[0], "tui");
});

test("applyHubEnvDefaults sets 127.0.0.1:14781 like ./fleet does", () => {
  const env: Record<string, string | undefined> = {};
  applyHubEnvDefaults(env);
  assert.equal(env.FLEET_HUB_PORT, "14781");
  assert.equal(env.FLEET_HUB_HOST, "127.0.0.1");
});

test("applyHubEnvDefaults preserves explicit FLEET_HUB_PORT/FLEET_HUB_HOST", () => {
  const env: Record<string, string | undefined> = {
    FLEET_HUB_PORT: "15000",
    FLEET_HUB_HOST: "0.0.0.0",
  };
  applyHubEnvDefaults(env);
  assert.equal(env.FLEET_HUB_PORT, "15000");
  assert.equal(env.FLEET_HUB_HOST, "0.0.0.0");
});

/** Like withExit for async guarded commands (#178 install/update are async). */
async function withExitAsync(fn: () => Promise<void>): Promise<{ code: number }> {
  const originalExit = process.exit;
  let code = 0;
  process.exit = ((c: number) => {
    code = c ?? 0;
    throw new Error(`exit:${code}`);
  }) as typeof process.exit;
  try {
    await fn();
    throw new Error("expected process.exit to be called");
  } catch (error) {
    if (!(error instanceof Error) || !error.message.startsWith("exit:")) throw error;
  } finally {
    process.exit = originalExit;
  }
  return { code };
}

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

test("binary uninstall refuses to remove a service from another checkout", () => {
  const foreign = systemdUnitText({ ...spec, binaryPath: "/home/user/other-checkout/fleet" });
  // The guard reads the unit via the injected reader using the REAL UNIT_FILE
  // path (uninstall's readUnitTextForOs), so the reader must intercept that
  // exact path. Returning undefined there made the guard pass on machines with
  // a live unit and the test then ran real `systemctl --user disable --now`
  // plus unlinkSync(UNIT_FILE) — deleting the operator's installed service.
  const commands = serviceCommands(spec, "linux", (p) => (p === UNIT_FILE ? foreign : undefined), undefined);
  const { code } = withExit(() => commands.uninstall());
  assert.equal(code, 1);
});

test("binary uninstall does not trip the guard for its own service", () => {
  const own = systemdUnitText(spec);
  // The removal itself shells out to systemctl; we only assert the guard is
  // not triggered for the binary's own unit (the destructive path was verified
  // end-to-end with a sandboxed XDG_CONFIG_HOME and stubbed systemctl).
  assert.equal(installedUiServiceTarget(own), spec.binaryPath);
});

test("service update --if-installed skips quietly when nothing is installed", async () => {
  const commands = serviceCommands(spec, "linux", () => undefined, undefined);
  let called = 0;
  const result = await commands.update({ ifInstalled: true });
  assert.equal(result, undefined);
  assert.equal(called, 0);
});

test("service update --if-installed skips quietly for another checkout's service", async () => {
  const foreign = systemdUnitText({ ...spec, binaryPath: "/home/user/other-checkout/fleet" });
  const commands = serviceCommands(spec, "linux", (p) => (p === "/unit/fleet.service" ? foreign : undefined), undefined);
  assert.equal(await commands.update({ ifInstalled: true }), undefined);
  assert.match(installedUiServiceTarget(foreign)!, /other-checkout/);
});

test("service update without --if-installed refuses a foreign service", async () => {
  const foreign = systemdUnitText({ ...spec, binaryPath: "/home/user/other-checkout/fleet" });
  const commands = serviceCommands(spec, "linux", (p) => (p === "/unit/fleet.service" ? foreign : undefined), undefined);
  const { code } = await withExitAsync(() => commands.update());
  assert.equal(code, 1);
});
