import { homedir } from "node:os";
import { resolve } from "node:path";
import { loadNetworkConfig, type NetDevice, type NetworkConfig } from "../src/node/config.js";
import { q, run, SSH_OPTS } from "../src/node/ops.js";
import { SERVICE_LABEL, SYSTEMD_UNIT } from "../src/node/drivers.js";
import { resolveLocalProviderDevice } from "./device.js";

export function resolveCoreTarget(config: NetworkConfig, target: string): NetDevice {
  const device = resolveLocalProviderDevice(config, target) ?? config.devices[target];
  if (!device) throw Error(`Unknown core: ${target}`);
  if (device.kind === "url") throw Error(`${target} is URL-managed; run provider/service commands on its host`);
  return device;
}

// Quote the literal suffix; only the leading home-directory shorthand expands remotely.
const shellPath = (path: string) => path === "~" ? '"$HOME"' : path.startsWith("~/") ? `"$HOME"/${q(path.slice(2))}` : q(path);
const localPath = (path: string) => resolve(path === "~" ? homedir() : path.startsWith("~/") ? resolve(homedir(), path.slice(2)) : path);

export function coreInvocation(config: NetworkConfig, device: NetDevice, command: string, interactive: boolean, binary?: string) {
  if (device.kind === "docker") return {
    cmd: "docker",
    args: ["exec", ...(interactive ? ["-it"] : []), "--workdir", "/opt/meall-fleet/apps/fleet-backend", `meall-fleet-${device.id}`, "env", "FLEET_HOME=/var/lib/meall-fleet", "sh", "-c", command],
  };
  if (device.kind === "local") return {
    cmd: "sh",
    args: ["-c", `${binary ? "" : `cd ${q(resolve(config.root, "apps/fleet-backend"))} && `}export FLEET_HOME=${q(localPath(device.homeDir))} && ${command}`],
  };
  if (device.kind !== "ssh" && device.kind !== "exe-dev") throw Error(`${device.id}: unsupported core kind ${device.kind}`);
  return {
    cmd: "ssh",
    args: [...SSH_OPTS, ...(interactive ? ["-t"] : []), device.ssh!, `export NVM_DIR="$HOME/.nvm"; [ ! -s "$NVM_DIR/nvm.sh" ] || . "$NVM_DIR/nvm.sh"; cd ${shellPath(device.codeDir)}/apps/fleet-backend && export FLEET_HOME=${shellPath(device.homeDir)} && ${command}`],
  };
}

export async function coreCommand(args: string[], binary?: string) {
  const [action, target, ...options] = args;
  if (!target || !["login", "providers", "status"].includes(action ?? "")) throw Error("Usage: fleet core login|providers|status TARGET [options]");
  const config = loadNetworkConfig(process.env.FLEET_INVOKE_DIR ?? process.cwd());
  const device = resolveCoreTarget(config, target);
  let command: string;
  let interactive = false;
  if (action === "providers") {
    if (options.length > 1 || (options[0] && options[0] !== "--json")) throw Error("Usage: fleet core providers TARGET [--json]");
    command = binary && device.kind === "local"
      ? `${q(binary)} provider status${options.length ? " --json" : ""}`
      : `npm --silent run provider:status${options.length ? " -- --json" : ""}`;
  } else if (action === "status") {
    if (options.length) throw Error("Usage: fleet core status TARGET");
    if (device.kind === "docker") command = "curl -fsS http://127.0.0.1:4780/healthz";
    else if (device.service === "launchd") command = `launchctl print "gui/$(id -u)/${SERVICE_LABEL}"`;
    else if (device.service === "systemd") command = `systemctl --user status ${SYSTEMD_UNIT}.service --no-pager`;
    else throw Error(`${target} has no managed service`);
  } else {
    const [requested, method] = options;
    const provider = requested === "codex" ? "openai-codex" : requested;
    if (!provider || !/^[a-zA-Z0-9_-]+$/.test(provider) || options.length > 2 || (method && !["oauth", "api_key"].includes(method))) throw Error("Usage: fleet core login TARGET PROVIDER [oauth|api_key]");
    if (device.kind !== "docker" && !device.service) throw Error(`${target} has no managed service; use provider:login on its host`);
    interactive = true;
    console.log(`\n== 1/3 · Authenticate ${provider} on ${target} ==`);
    const update = `const fs = require("node:fs"); const p = require("node:path").join(process.env.FLEET_HOME, "backend.env"); const text = fs.readFileSync(p, "utf8"); fs.writeFileSync(p, text.replace(/^FLEET_PROVIDER=.*\\n?/gm, "") + "\\nFLEET_PROVIDER=" + process.argv[1] + "\\n", { mode: 0o600 });`;
    const restart = device.kind === "docker" ? "" : device.service === "launchd" ? ` && launchctl kickstart -k "gui/$(id -u)/${SERVICE_LABEL}"` : ` && systemctl --user restart ${SYSTEMD_UNIT}.service`;
    command = binary && device.kind === "local"
      ? `${q(binary)} provider login ${q(provider)}${method ? ` ${q(method)}` : ""}${restart}`
      : `npm run provider:login -- ${q(provider)}${method ? ` ${q(method)}` : ""} && printf '\\n== 2/3 · Apply provider and restart core ==\\n' && node -e ${q(update)} ${q(provider)}${restart}`;
  }
  const invocation = coreInvocation(config, device, command, interactive, binary);
  await run(invocation.cmd, invocation.args, { interactive: true });
  if (action === "login" && device.kind === "docker") await run("docker", ["restart", `meall-fleet-${device.id}`], { echo: true });
  if (action === "login") console.log(`\n== 3/3 · Provider applied on ${target} ==`);
}
