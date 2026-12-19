// Multi-call entry for the #175 single binary. Subcommands mirror the ./fleet
// launcher so a user without the checkout can do the equivalent of
// install/uninstall/service/status/ui/tui; checkout mode and ./fleet stay
// unchanged. `serve` is the explicit backend subcommand (a bare `fleet` shows help).
// runs the fleet-backend server.
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";
import { readSync } from "node:fs";
import { serviceCommands } from "./cli/service.js";
import { statusCommand } from "./cli/status.js";
// #175 hardening: a deployed binary must identify itself (`fleet --version`);
// the version is read from the bundled package manifest at build time.
import fleetPackageJson from "../package.json" with { type: "json" };

export const FLEET_VERSION: string = (fleetPackageJson as unknown as { version: string }).version;

const usage = `Usage: fleet COMMAND
  serve              Run the fleet-backend server (explicit subcommand)
  ui                 Run the local Web UI hub (frontend embedded in the binary)
  tui [device...]    Run the TUI
  status [--json]    Show configured devices via the local Web UI hub
  version            Print the fleet version embedded in this binary
  service install|update|start|stop|restart|status|uninstall  Manage the local Web UI service
  install            Install the local Web UI service (Linux systemd / macOS launchd) and start it
  uninstall [--purge]  Remove the service; keep data unless --purge (type PURGE to confirm)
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


export function runCli(argv = process.argv.slice(2)): void | Promise<void> {
  const [command, ...rest] = argv;
  // #175 UX hardening: a bare `fleet` shows the help screen (like ./fleet with
  // no arguments) instead of silently starting a server that collides with the
  // running service's database lock. `fleet serve` stays the explicit backend
  // command, and the installed service units always name their subcommand.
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
    case "status":
      return statusCommand(rest);
    case "service": {
      const commands = serviceCommands();
      const action = rest[0];
      const fn = commands[action as keyof typeof commands];
      if (!fn) {
        process.stderr.write("Usage: fleet service install|update|start|stop|restart|status|uninstall\n");
        process.exit(2);
      }
      if (action === "update") {
        // Mirror ./fleet service update [--if-installed]: skip quietly when no
        // service for this binary is installed.
        const flags = rest.slice(1);
        const ifInstalled = flags.includes("--if-installed");
        if (flags.some((f) => f !== "--if-installed")) {
          process.stderr.write("Usage: fleet service update [--if-installed]\n");
          process.exit(2);
        }
        (commands.update as (options?: { ifInstalled?: boolean }) => void)({ ifInstalled });
        return;
      }
      fn();
      return;
    }
    case "install": {
      if (process.platform !== "linux" && process.platform !== "darwin") {
        console.error(`A full Fleet install supports Linux with systemd and macOS; ${process.platform} is not supported.`);
        process.exit(1);
      }
      mkdirSync(join(fleetHome(), "start"), { recursive: true });
      serviceCommands().install();
      serviceCommands().start();
      const host = process.env.FLEET_HUB_HOST ?? "127.0.0.1";
      const port = process.env.FLEET_HUB_PORT ?? "14781";
      console.log(`MeAll Fleet installed. UI: http://${host}:${port}/`);
      console.log(
        "Binary-mode install runs the Web UI hub; connect devices in the hub UI (attach/attach-docker) or with a source checkout's `./fleet device ...`.",
      );
      return;
    }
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
      serviceCommands().uninstall();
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
