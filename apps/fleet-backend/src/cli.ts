// Multi-call entry for the #175 single binary. Subcommands mirror the ./fleet
// launcher so a user without the checkout can do the equivalent of
// install/uninstall/service/status/ui/tui; checkout mode and ./fleet stay
// unchanged. `serve` is the explicit backend subcommand (a bare `fleet` shows help).
// runs the fleet-backend server.
import { readSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";
import { defaultHubGuardDeps, serviceCommands } from "./cli/service.js";
import { coreServiceCommands, defaultCoreSpec } from "./cli/core-service.js";
import { runInstall } from "./cli/install.js";
import { runMigrate } from "./cli/migrate.js";
import { statusCommand } from "./cli/status.js";
// #175 hardening: a deployed binary must identify itself (`fleet --version`);
// the version is read from the bundled package manifest at build time, via the
// shared runtime source (#193: src/version.ts is what /healthz reports too).
export { FLEET_VERSION } from "./version.js";
import { FLEET_VERSION } from "./version.js";

const usage = `Usage: fleet COMMAND
  serve              Run the fleet-backend server (explicit subcommand)
  ui                 Run the local Web UI hub (frontend embedded in the binary)
  tui [device...]    Run the TUI
  device ...         Add, update, start, edit or remove a device
  network ...        Manage network membership and transfers
  core ...           Manage a configured core
  pack ...           Manage reviewed packs on a core
  browser bridge ... Run the explicitly authorized Chromium companion
  status [--json]    Show configured devices via the local Web UI hub
  provider login PROVIDER [oauth|api_key]  Authenticate on this core host
  provider status [--json]  List providers and saved credential types (no secrets)
  version            Print the fleet version embedded in this binary
  service install|update|start|stop|restart|status|uninstall  Manage the local Web UI service
  install [--core]   First-run install: token + core service + pack bundle, and (unless
                     --core) the Web UI service, then prints a ready summary
  migrate [--core]   Adopt a checkout-era install into this binary's services (reports
                     detected artifacts; never runs sudo)
  uninstall [--purge]  Remove the services; keep data unless --purge (type PURGE to confirm)
  help               Show this help

Single-binary notes:
- Data lives in FLEET_HOME (default ~/.local/share/meall-fleet); no node/npm and
  no source checkout are needed at runtime. ./fleet checkout mode is unchanged.
- The Web UI hub serves the frontend embedded in the binary; FLEET_HUB_HOST and
  FLEET_HUB_PORT behave exactly as in checkout mode (default 127.0.0.1:14781).
- A fleet-network.yaml found in the invocation directory (or its parents, or
  FLEET_NETWORK_FILE) configures the hub's device list, as in checkout mode.
- The installed service points at this binary's own path (refuses to replace a
  service installed from another checkout), like ./fleet service install.
`;

function fleetHome() {
  return process.env.FLEET_HOME ?? join(process.env.XDG_DATA_HOME ?? join(homedir(), ".local", "share"), "meall-fleet");
}

/**
 * Default the hub to the same host/port the launcher uses (127.0.0.1:14781),
 * so `fleet ui` and `fleet status` agree when no env is set. Checkout mode is
 * unaffected: ./fleet exports these explicitly.
 */
export function applyHubEnvDefaults(env: Record<string, string | undefined>): void {
  env.FLEET_HUB_PORT ??= "14781";
  env.FLEET_HUB_HOST ??= "127.0.0.1";
}

/**
 * Rewrite process.argv so the TUI's own parseArgs(process.argv.slice(2)) sees
 * only the arguments after the `tui` subcommand word.
 */
export function prepareTuiProcessArgv(
  processArgv: string[],
  restArgs: readonly string[],
): void {
  processArgv.splice(2, Math.max(processArgv.length - 2, 0), ...restArgs);
}


export async function runCli(argv = process.argv.slice(2)): Promise<void> {
  const [command, ...rest] = argv;
  process.env.FLEET_BINARY_PATH = process.execPath;
  // #175 UX hardening: a bare `fleet` shows the help screen (like ./fleet with
  // no arguments) instead of silently starting a server that collides with the
  // running service's database lock. `fleet serve` stays the explicit backend
  // command, and the installed service units always name their subcommand.
  if (["ui", "device", "core", "pack"].includes(command ?? "")) {
    const { prepareDeploymentSources } = await import("./cli/deployment-sources.js");
    await prepareDeploymentSources();
  }
  switch (command ?? "help") {
    case "help":
    case "--help":
    case "-h":
      process.stdout.write(usage);
      return;
    case "version":
    case "--version":
    case "-v":
      process.stdout.write(`fleet ${FLEET_VERSION} (single binary)\n`);
      return;
    case "serve":
    case "backend": {
      // The backend reads its own argv (flags like --port); the leading
      // subcommand word is ignored by its indexOf-based flag parsing.
      // #175 hardening: a second `fleet serve` against the live device's lock
      // must print a human message, not a raw stack trace.
      void import("./main.js").catch((error: unknown) => {
        const message = error instanceof Error ? error.message : String(error);
        const owned = /Database already owned by process (\d+)/.exec(message);
        if (owned) {
          process.stderr.write(
            `Fleet is already running here (pid ${owned[1]} owns the FLEET_HOME database).\n` +
              "Use `fleet status` or the Web UI to interact with it; `fleet service restart` replaces it.\n",
          );
        } else {
          console.error(error);
        }
        process.exitCode = 1;
      });
      return;
    }
    case "ui": {
      // The hub resolves fleet-network.yaml and management paths from the
      // invocation directory (import.meta.url is unusable inside the binary).
      process.env.FLEET_HUB_APP_DIR ??= process.env.FLEET_INVOKE_DIR ?? process.cwd();
      applyHubEnvDefaults(process.env);
      void import("#fleet-bundled/hub");
      return;
    }
    case "tui": {
      // The TUI parses process.argv.slice(2) itself; drop the leading
      // subcommand word so `fleet tui mac-mini` reaches it as ["mac-mini"].
      prepareTuiProcessArgv(process.argv, rest);
      void import("#fleet-bundled/tui");
      return;
    }
    case "device": {
      const { deviceCommand } = await import("../../fleet-sdk/scripts/device.js");
      return deviceCommand(rest);
    }
    case "network": {
      const { networkCommand } = await import("../../fleet-sdk/scripts/network.js");
      return networkCommand(rest);
    }
    case "core": {
      if (rest[0] === "pack") {
        const { localPackCommand } = await import("./cli/pack.js");
        if (await localPackCommand(rest.slice(1))) return;
        const { packCommand } = await import("../../fleet-sdk/scripts/pack.js");
        return packCommand(rest.slice(1));
      }
      const { coreCommand } = await import("../../fleet-sdk/scripts/core.js");
      return coreCommand(rest, process.execPath);
    }
    case "pack": {
      const { localPackCommand } = await import("./cli/pack.js");
      if (await localPackCommand(rest)) return;
      const { packCommand } = await import("../../fleet-sdk/scripts/pack.js");
      return packCommand(rest);
    }
    case "browser": {
      const { browserCommand } = await import("../../fleet-browser-bridge/src/cli.js");
      return browserCommand(rest);
    }
    case "status":
      return statusCommand(rest);
    case "service": {
      // `fleet service <action>` targets the Web UI hub (back-compat);
      // `fleet service ui <action>` and `fleet service core <action>` are explicit.
      let args = rest;
      let commands = serviceCommands(undefined, undefined, undefined, defaultHubGuardDeps()) as unknown as Record<string, (options?: { ifInstalled?: boolean }) => void>;
      if (args[0] === "ui" || args[0] === "core") {
        const component = args.shift();
        if (component === "core") {
          const core = coreServiceCommands(defaultCoreSpec());
          commands = Object.fromEntries((["install", "update", "start", "stop", "restart", "status", "uninstall"] as const).map(name => [name, (options?: { ifInstalled?: boolean }) => {
            const result = name === "update" ? core.update(options) : core[name]();
            if (!result.ok) { console.error(result.message); process.exitCode = 1; }
            else if (result.note) console.log(result.note);
          }])) as typeof commands;
        }
      }
      const action = args[0];
      const fn = commands[action as keyof typeof commands];
      if (!fn) {
        process.stderr.write(
          "Usage: fleet service [ui|core] install|update|start|stop|restart|status|uninstall\n",
        );
        process.exit(2);
      }
      if (action === "update") {
        // Mirror ./fleet service update [--if-installed]: skip quietly when no
        // service for this binary is installed.
        const flags = args.slice(1);
        const ifInstalled = flags.includes("--if-installed");
        if (flags.some((f) => f !== "--if-installed")) {
          process.stderr.write("Usage: fleet service update [--if-installed]\n");
          process.exit(2);
        }
        // #178: install/update are async (foreign-agent scan + port probe).
        return await (commands.update as (options?: { ifInstalled?: boolean }) => Promise<void>)({ ifInstalled });
      }
      return await (fn as () => Promise<void>)();
    }
    case "provider": {
      const [action, ...args] = rest;
      if (action === "login") {
        const { loginProvider } = await import("./cli/provider-login.js");
        if (args.length < 1 || args.length > 2) throw Error("Usage: fleet provider login PROVIDER [oauth|api_key]");
        await loginProvider(args);
        console.log("Credentials saved. Restart your core with `fleet service core restart` (or restart foreground `fleet serve`) to refresh models. Existing session models are unchanged.");
        return;
      }
      if (action === "status" || action === "list") {
        const { providerStatus } = await import("./cli/provider-status.js");
        return providerStatus(args);
      }
      throw Error("Usage: fleet provider login PROVIDER [oauth|api_key] | status [--json]");
    }
    case "install":
      // Full first-run experience (token, core service, pack bundle, Web UI
      // service, ready summary); --core installs the core only.
      return runInstall(rest);
    case "migrate":
      // Adopt a checkout-era install: detect its services, remove the
      // checkout-owned user units, then run this binary's install.
      return runMigrate(rest);
    case "uninstall": {
      let purge = false;
      for (const arg of rest) {
        if (arg === "--purge") purge = true;
        else {
          process.stderr.write("Usage: fleet uninstall [--purge]\n");
          process.exit(2);
        }
      }
      if (purge) {
        process.stdout.write("This permanently removes Fleet data (FLEET_HOME). Type PURGE to continue: ");
        const buffer = Buffer.alloc(64);
        const n = readSync(0, buffer, 0, 64, null);
        if (buffer.subarray(0, n).toString("utf8").trim() !== "PURGE") {
          console.error("Cancelled.");
          process.exit(1);
        }
      }
      const coreResult = coreServiceCommands(defaultCoreSpec()).uninstall();
      if (!coreResult.ok) console.error(coreResult.message);
      else if (coreResult.note && coreResult.note !== "No core service installed.") console.log(coreResult.note);
      serviceCommands(undefined, undefined, undefined, defaultHubGuardDeps()).uninstall();
      if (purge) {
        rm_(fleetHome());
        console.log("Local Fleet data purged.");
      }
      return;
    }
    default:
      process.stderr.write(usage);
      process.exit(2);
  }
}

const rm_ = (p: string) => import("node:fs").then((fs) => fs.rmSync(p, { recursive: true, force: true }));

// Only the compiled entry runs the CLI; tests import runCli().
if (process.argv[1]?.endsWith("bin.ts") || process.argv[1]?.endsWith("bin.js")) {
  void Promise.resolve(runCli()).catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
