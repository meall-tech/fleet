// `fleet install` orchestration for the #175 single binary: a complete
// first-run experience on a machine with nothing installed.
//
// Steps (idempotent — re-running reports state and repairs what is missing):
//   1. Ensure FLEET_HOME and a backend token (same semantics as `npm run token`).
//   2. Extract the embedded core pack bundle (packs/bundle.json + archives,
//      embedded at build time with `--asset`) into $FLEET_HOME/pack-bundle.
//   3. Install + start the core as the binary's own user-level service
//      (systemd user unit / launchd agent) — or defer to a checkout-managed
//      system unit, never clobbering it.
//   4. Unless --core: install + start the Web UI hub service.
//   5. Print a ready summary (UI URL, data dir, attach/tui instructions) and
//      warn about machine-level tools Fleet jobs need (npm, git, gh).
//
// Degradation: without a systemd user bus (Linux) or launchd (macOS), every
// step reports a clear message with foreground-run instructions — never a
// stack trace; `fleet serve` / `fleet ui` keep working.
import { existsSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";
import { embeddedBundle, embeddedFiles, extractEmbeddedBundle, type EmbeddedBundle } from "./embedded-bundle.js";
import { coreServiceCommands, defaultCoreSpec, systemdUserAvailable } from "./core-service.js";
import { defaultHubGuardDeps, serviceCommands } from "./service.js";
import { NetworkRegistry } from "../../../fleet-sdk/src/node/registry.js";
import { loadConfig } from "../config.js";
import { registerInstalledLocalCore } from "./register-local.js";
import { ensureFleetToken, defaultFleetEnvFile } from "./token.js";

export function fleetHomeDir(env = process.env, home = homedir()): string {
  return env.FLEET_HOME ?? join(env.XDG_DATA_HOME ?? join(home, ".local", "share"), "meall-fleet");
}

/** Tools Fleet jobs commonly need on the *system* PATH; warn when missing. */
export const INSTALL_TOOLS = ["npm", "git", "gh"] as const;

/** The tools from `tools` that no PATH directory provides. */
export function missingTools(
  pathValue: string,
  tools: readonly string[] = INSTALL_TOOLS,
  exists: (p: string) => boolean = existsSync,
): string[] {
  return tools.filter((tool) => {
    for (const dir of pathValue.split(":")) {
      if (!dir) continue;
      if (exists(join(dir, tool))) return false;
    }
    return true;
  });
}

/** Parse install flags; unknown flags exit 2. */
export function parseInstallFlags(argv: readonly string[]): { coreOnly: boolean } {
  const coreOnly = argv.includes("--core");
  for (const arg of argv) {
    if (arg !== "--core") {
      console.error(`Usage: fleet install [--core] (unknown flag: ${arg})`);
      process.exit(2);
    }
  }
  return { coreOnly };
}


/**
 * Run the full install. Prints progress and the final ready summary; exits
 * non-zero only when a service action hard-fails (refusals keep the message
 * above the summary).
 */
export async function runInstall(argv: string[] = process.argv.slice(2)): Promise<void> {
  const { coreOnly } = parseInstallFlags(argv);
  if (process.platform !== "linux" && process.platform !== "darwin") {
    console.error(`A full Fleet install supports Linux with systemd and macOS; ${process.platform} is not supported.`);
    process.exit(1);
  }
  const os = process.platform;
  const home = fleetHomeDir();
  const bundleDir = process.env.FLEET_PACK_BUNDLE_DIR ?? join(home, "pack-bundle");
  const envFile = defaultFleetEnvFile();
  const lines: string[] = [];
  let failed = false;
  let coreFailed = false;

  // 1. Token bootstrap (kept on re-runs).
  const token = ensureFleetToken(envFile);
  lines.push(`Token: ${token.created ? "minted" : "kept"} in ${envFile}`);

  // 2. Core pack bundle: extract the embedded archive set (build-time --asset)
  // into FLEET_HOME so the core can install packs inactive at boot.
  const bundle = embeddedBundle(embeddedFiles());
  let packBundleDir: string | undefined = process.env.FLEET_PACK_BUNDLE_DIR;
  if (bundle) {
    await extractEmbeddedBundle(bundle, bundleDir);
    packBundleDir = bundleDir;
    lines.push(
      `Pack bundle: ${Object.keys(bundle.files).length} embedded pack archive(s) extracted to ${bundleDir} (installs inactive)`,
    );
  } else if (packBundleDir) {
    lines.push(`Pack bundle: using FLEET_PACK_BUNDLE_DIR=${packBundleDir}`);
  } else {
    lines.push("Pack bundle: none embedded in this binary; install packs from a checkout's dist/ if needed.");
  }

  // 3. Core service (the binary's own `fleet serve`), user-level.
  const core = coreServiceCommands(defaultCoreSpec({ packBundleDir }));
  let coreExternal = false;
  const coreInstall = core.install();
  if (!coreInstall.ok) {
    console.error(coreInstall.message);
    if (coreInstall.reason === "external") coreExternal = true; // e.g. a checkout's system unit exists
    else {
      failed = true;
      coreFailed = true;
    }
  } else {
    lines.push(`Core: ${coreInstall.note ?? "installed"}`);
  }
  if (coreInstall.ok) {
    const started = core.start();
    if (!started.ok) {
      console.error(started.message);
      failed = true;
      coreFailed = true;
    } else {
      lines.push("Core: started as a user service (Restart=on-failure)");
    }
  }

  if (!coreExternal && !coreFailed) {
    const registry = new NetworkRegistry();
    try {
      const config = loadConfig([]);
      const id = registerInstalledLocalCore(registry, `http://127.0.0.1:${config.port}`, config.token);
      lines.push(`Device: ${id} registered locally (existing identities and credentials preserved)`);
    } catch (error) {
      console.error(error instanceof Error ? error.message : String(error));
      failed = true;
    } finally { registry.close(); }
  }

  // 4. Web UI hub service (skipped by --core).
  if (!coreOnly) {
    if (os === "linux" && !systemdUserAvailable()) {
      console.error(
        "systemd user services are not available in this session; the Web UI hub cannot be installed as a service.\n" +
          "Run the hub in a foreground terminal instead: `fleet ui` (then visit http://127.0.0.1:14781/).",
      );
      failed = true;
    } else {
      await serviceCommands(undefined, undefined, undefined, defaultHubGuardDeps()).install();
      await serviceCommands(undefined, undefined, undefined, defaultHubGuardDeps()).start();
      lines.push("Web UI: installed and started as a user service");
    }
  } else {
    lines.push("Web UI: skipped (--core installs the core only; run `fleet ui` or `fleet service install` later).");
  }

  // 5. Machine-level tool warnings.
  for (const tool of missingTools(process.env.PATH ?? "")) {
    lines.push(
      `Warning: \`${tool}\` was not found on the system PATH; Fleet jobs that need it will fail until it is installed.`,
    );
  }

  // Ready summary.
  const host = process.env.FLEET_HUB_HOST ?? "127.0.0.1";
  const port = process.env.FLEET_HUB_PORT ?? "14781";
  lines.push("");
  // Only claim readiness when nothing hard-failed above; a refused/degraded
  // core must not ship a mixed "Fleet is ready." signal to first-run users.
  lines.push(failed ? "Fleet is NOT fully installed — fix the messages above, then re-run `fleet install`." : "Fleet is ready.");
  lines.push(`  Data dir:  ${home}`);
  if (coreFailed) lines.push("  Core:      run `fleet serve` in the foreground (service install/start failed above)");
  else if (!coreExternal) lines.push("  Core:      this binary's `fleet serve`, managed by `fleet service core …`");
  lines.push(
    failed && !coreOnly
      ? "  Web UI:    run `fleet ui` in the foreground (service install failed above)"
      : `  Web UI:    http://${host}:${port}/  (device attach/attach-docker in the hub)`,
  );
  lines.push("  Devices:   the local core is registered after successful installation; attach other devices in the Web UI");
  lines.push("  Provider:  `fleet provider login PROVIDER [oauth|api_key]`, then `fleet service core restart`");
  lines.push("  Clients:   `fleet tui [device]`, or any Web UI at http://<device-host>:14781/");
  lines.push("  Upgrade:   replace the binary, then `fleet service update` + `fleet service core update`");
  for (const line of lines) console.log(line);
  if (failed) process.exit(1);
}

export type { EmbeddedBundle };
