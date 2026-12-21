// `fleet migrate`: adopt a machine that was previously installed in checkout
// mode (or a mixed state) into the binary's own user-level services.
//
// Motivation (issue follow-up to #181): real machines accumulated mixed
// states — a checkout-era *system* core unit, checkout-owned user UI units,
// and a binary install — because checkout and binary installs share unit
// names but not ownership. Migrate makes that transition explicit:
//
//   1. Detect checkout-owned artifacts (never clobber anything blindly).
//   2. If a checkout-era *system* core unit exists, it must be removed first
//      (sudo is required and never automated here): print the exact commands
//      and exit non-zero so the operator acts deliberately.
//   3. Otherwise remove the checkout-owned user UI unit, then run the normal
//      binary first-run install (token kept, core + UI user services).
//
// Degradation matches `fleet install`: without a user service manager, print
// foreground-run instructions instead of failing with a stack trace.
import { existsSync, readFileSync, rmSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { homedir } from "node:os";
import { CORE_LAUNCHD_PLIST, CORE_UNIT_NAME, SYSTEM_UNIT_FILE, userUnitDir } from "./core-service.js";
import { UNIT_FILE, serviceCommands, defaultHubGuardDeps } from "./service.js";
import { runInstall } from "./install.js";

export interface CheckoutArtifact {
  kind: "system-core-unit" | "user-core-unit" | "user-ui-unit" | "core-launchd-plist";
  path: string;
  /** Short human description of who owns it and why it matters. */
  detail: string;
}

/** Pure detection: which checkout-owned service artifacts exist right now. */
export function detectCheckoutArtifacts(
  os = process.platform,
  unitFile: string = UNIT_FILE,
  systemUnitFile: string = SYSTEM_UNIT_FILE,
  corePlist: string = CORE_LAUNCHD_PLIST,
  coreUnitFile: string = join(userUnitDir(), CORE_UNIT_NAME),
  exists: (p: string) => boolean = existsSync,
  readFile: (p: string) => string = (p) => readFileSync(p, "utf8"),
): CheckoutArtifact[] {
  const found: CheckoutArtifact[] = [];
  if (os === "linux" && exists(systemUnitFile)) {
    found.push({
      kind: "system-core-unit",
      path: systemUnitFile,
      detail: "system-level core unit (installed from a checkout; runs the core with sudo privileges)",
    });
  }
  if (os === "linux" && exists(unitFile)) {
    const text = readFile(unitFile);
    // Checkout-owned UI units are identified by their WorkingDirectory: the
    // old launcher wrote `<checkout>/apps/fleet-web`. A binary install writes
    // WorkingDirectory=$HOME, so a binary unit never matches.
    if (/WorkingDirectory=.*\/apps\/fleet-web/.test(text)) {
      found.push({
        kind: "user-ui-unit",
        path: unitFile,
        detail: "user Web UI unit owned by a source checkout (WorkingDirectory inside apps/fleet-web)",
      });
    }
  }
  if (os === "linux" && exists(coreUnitFile)) {
    const text = readFile(coreUnitFile);
    // Checkout-era core units exec tsx (or node) against the checkout's
    // fleet-backend sources; binary units exec the installed binary directly.
    if (/ExecStart=.*(tsx|node).*fleet-backend.*main\.ts/.test(text)) {
      found.push({
        kind: "user-core-unit",
        path: coreUnitFile,
        detail: "user core unit running the core from a source checkout (tsx/node)",
      });
    }
  }
  if (os === "darwin" && exists(corePlist)) {
    const text = readFile(corePlist);
    if (!/fleet serve|fleet-backend/.test(text) || /fleet-backend\/node_modules|\/fleet\/apps/.test(text)) {
      found.push({
        kind: "core-launchd-plist",
        path: corePlist,
        detail: "launchd core plist pointing into a source checkout",
      });
    }
  }
  return found;
}

/** Pure plan: what migrate will do for the detected artifacts. */
export function migrationPlan(artifacts: readonly CheckoutArtifact[]): { blocked: boolean; steps: string[]; sudoCommands: string[] } {
  const systemUnit = artifacts.find((a) => a.kind === "system-core-unit");
  const steps: string[] = [];
  const sudoCommands: string[] = [];
  if (artifacts.some((a) => a.kind === "user-core-unit")) {
    steps.push(
      "Stop the checkout-era user core service and remove its unit (the binary core will take over the same name).",
    );
  }
  if (systemUnit) {
    sudoCommands.push(`sudo systemctl disable --now meall-fleet-backend.service`);
    sudoCommands.push(`sudo rm ${systemUnit.path}`);
    sudoCommands.push(`sudo systemctl daemon-reload`);
    steps.push(
      "Remove the checkout-era system core unit (requires sudo — Fleet never automates sudo), then re-run `fleet migrate`.",
    );
    return { blocked: true, steps, sudoCommands };
  }
  for (const a of artifacts) {
    if (a.kind === "user-ui-unit") steps.push(`Remove the checkout-owned Web UI unit at ${a.path}, then install this binary's services.`);
    if (a.kind === "core-launchd-plist") steps.push(`Replace the checkout-pointing core plist at ${a.path} with this binary's own launchd agent.`);
  }
  if (!artifacts.length) steps.push("No checkout-owned services detected; the binary install will (re)create its own services.");
  return { blocked: false, steps, sudoCommands };
}

/** Remove a checkout-owned user UI unit (user scope only; never sudo). */
export function removeCheckoutUiUnit(
  unitFile: string = UNIT_FILE,
  run: (cmd: string, args: string[]) => { status: number | null } = (cmd, args) =>
    spawnSync(cmd, args, { stdio: "ignore" }),
): { ok: boolean; message: string } {
  // Scope the manager call to the REAL user unit only. When tests or tooling
  // pass a sandboxed path (temp XDG_CONFIG_HOME), the process environment can
  // still point at the real user manager (e.g. the core's own env), and
  // disabling the live service would be a destructive accident.
  const scoped = unitFile === UNIT_FILE;
  if (scoped) {
    try {
      run("systemctl", ["--user", "disable", "--now", "meall-fleet-ui.service"]);
    } catch {
      /* absent manager: the file removal below still applies */
    }
  }
  try {
    rmSync(unitFile, { force: true });
  } catch {
    /* nothing to remove */
  }
  return { ok: true, message: `Removed ${unitFile}.` };
}

/** Stop and remove a checkout-owned user CORE unit (user scope only; never sudo). */
export function removeCheckoutCoreUnit(
  unitFile: string = join(userUnitDir(), CORE_UNIT_NAME),
  run: (cmd: string, args: string[]) => { status: number | null } = (cmd, args) =>
    spawnSync(cmd, args, { stdio: "ignore" }),
): { ok: boolean; message: string } {
  // Same scoping rule as removeCheckoutUiUnit: only call the manager for the
  // real unit path, never for a sandboxed test path.
  const real = join(userUnitDir(), CORE_UNIT_NAME);
  if (unitFile === real) {
    try {
      run("systemctl", ["--user", "disable", "--now", CORE_UNIT_NAME]);
    } catch {
      /* absent manager: file removal still applies */
    }
  }
  try {
    rmSync(unitFile, { force: true });
  } catch {
    /* nothing to remove */
  }
  try {
    run("systemctl", ["--user", "daemon-reload"]);
  } catch {
    /* absent manager */
  }
  return { ok: true, message: `Removed ${unitFile}; the binary core takes over.` };
}

export async function runMigrate(argv: readonly string[]): Promise<void> {
  const coreOnly = argv.includes("--core");
  for (const arg of argv) {
    if (arg !== "--core") {
      console.error(`Usage: fleet migrate [--core] (unknown flag: ${arg})`);
      process.exit(2);
    }
  }
  const artifacts = detectCheckoutArtifacts();
  const plan = migrationPlan(artifacts);
  if (artifacts.length) {
    console.log("Checkout-era Fleet services detected:");
    for (const a of artifacts) console.log(`  - ${a.path} — ${a.detail}`);
  } else {
    console.log("No checkout-era Fleet services detected.");
  }
  for (const step of plan.steps) console.log(`  · ${step}`);
  if (plan.blocked) {
    console.log("\nRun these commands first, then re-run `fleet migrate`:");
    for (const c of plan.sudoCommands) console.log(`  ${c}`);
    console.log("(Removing the old core stops the checkout-era Fleet core and its sessions.)");
    process.exitCode = 1;
    return;
  }
  const coreUnit = artifacts.find((a) => a.kind === "user-core-unit");
  if (coreUnit && existsSync(coreUnit.path)) {
    const r = removeCheckoutCoreUnit(coreUnit.path);
    console.log(r.message);
  }
  const uiUnit = artifacts.find((a) => a.kind === "user-ui-unit");
  if (uiUnit && existsSync(uiUnit.path)) {
    const r = removeCheckoutUiUnit(uiUnit.path);
    console.log(r.message);
  }
  console.log("");
  return runInstall(coreOnly ? ["--core"] : []);
}
