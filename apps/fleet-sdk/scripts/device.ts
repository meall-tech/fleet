import { existsSync, readFileSync } from "node:fs";
import { createServer } from "node:net";
import { resolve } from "node:path";
import { stringify } from "yaml";
import { parseNetworkConfig, loadNetworkConfig, tryLoadNetworkConfig, syncConfigToRegistry, DEFAULT_START_DIR } from "../src/node/config.js";
import { detachNetworkDevice, readNetworkDocument, withNetworkMutation, writeNetworkDocument } from "../src/node/config-file.js";
import { NetworkRegistry } from "../src/node/registry.js";
import { desktopSecretPath } from "../src/node/docker-device.js";
import { drivers, runDeviceAdd } from "../src/node/drivers.js";
import { requireDockerBuildInputs } from "../src/node/docker-build.js";
import { deploymentRoot, requireSourceDeployInputs } from "../src/node/source-checkout.js";
import { readHidden } from "../src/node/secret-prompt.js";
import { run, SSH_OPTS } from "../src/node/ops.js";

interface ParsedArgs { positional: string[]; values: Map<string, string>; switches: Set<string> }
function parseArgs(args: string[]): ParsedArgs {
  const positional: string[] = [];
  const values = new Map<string, string>();
  const switches = new Set<string>();
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    if (!arg.startsWith("--")) { positional.push(arg); continue; }
    const eq = arg.indexOf("=");
    const key = arg.slice(2, eq < 0 ? undefined : eq);
    if (["stop", "destroy", "uninstall", "purge", "yes", "attach"].includes(key)) switches.add(key);
    else {
      const value = eq >= 0 ? arg.slice(eq + 1) : args[++i];
      if (!value || value.startsWith("--")) throw Error(`--${key} needs a value`);
      values.set(key, value);
    }
  }
  return { positional, values, switches };
}

function networkFile() {
  if (process.env.FLEET_NETWORK_FILE) return resolve(process.env.FLEET_NETWORK_FILE);
  const start = process.env.FLEET_INVOKE_DIR ?? process.cwd();
  return resolve(tryLoadNetworkConfig(start)?.file ?? resolve(start, "fleet-network.yaml"));
}
function callerPath(path: string) { return resolve(process.env.FLEET_INVOKE_DIR ?? process.cwd(), path); }

function serviceForPlatform(platform: string): "systemd" | "launchd" {
  if (platform === "linux") return "systemd";
  if (platform === "darwin") return "launchd";
  throw Error(`Automatic core installation is not supported on ${platform}`);
}

async function sshService(target: string): Promise<"systemd" | "launchd"> {
  const result = await run("ssh", [...SSH_OPTS, target, "uname -s"], { timeoutMs: 20_000 });
  const os = result.stdout.trim();
  if (os === "Linux") return "systemd";
  if (os === "Darwin") return "launchd";
  throw Error(`${target}: unsupported remote OS ${os || "(unknown)"}`);
}

function deviceEntry(type: string, id: string, values: Map<string, string>): Record<string, unknown> {
  const port = Number(values.get("port") ?? "4780");
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error("--port must be between 1 and 65535");
  const name = values.get("name") ?? id;
  const url = values.get("url");
  if (type === "local") {
    const service = values.get("service") ?? serviceForPlatform(process.platform);
    return { name, kind: "local", port, url: url ?? `http://127.0.0.1:${port}`, service, host: "127.0.0.1", start_dirs: [DEFAULT_START_DIR] };
  }
  if (type === "ssh") {
    const target = values.get("ssh");
    if (!target) throw Error("SSH devices need --ssh <user@host-or-ssh-alias>");
    const service = values.get("service");
    if (service && service !== "systemd" && service !== "launchd") throw Error("--service must be systemd or launchd");
    const host = values.get("url") ? undefined : target.split("@").at(-1);
    return {
      name, kind: "ssh", ssh: target, service: service ?? "systemd", port,
      url: url ?? `http://${host}:${port}`, host: "0.0.0.0", start_dirs: [DEFAULT_START_DIR],
    };
  }
  if (type === "exe-dev") {
    const vm = values.get("vm") ?? id;
    return {
      name, kind: "exe-dev", vm, service: "systemd", port,
      ...(url ? { url } : {}), host: "0.0.0.0", start_dirs: [DEFAULT_START_DIR],
      create: {
        ...(values.get("cpu") ? { cpu: Number(values.get("cpu")) } : {}),
        ...(values.get("memory") ? { memory: values.get("memory") } : {}),
        ...(values.get("disk") ? { disk: values.get("disk") } : {}),
      },
    };
  }
  if (type === "docker") {
    const dockerBind = values.get("bind") ?? "127.0.0.1";
    const desktopPort = Number(values.get("desktop-port"));
    if (!Number.isInteger(desktopPort) || desktopPort < 1 || desktopPort > 65535) throw Error("--desktop-port must be between 1 and 65535");
    return { name, kind: "docker", port, desktop_port: desktopPort, url: url ?? `http://127.0.0.1:${port}`, docker_bind: dockerBind, host: "0.0.0.0", start_dirs: ["/workspace"] };
  }
  if (type === "url" || type === "other") {
    if (!url) throw Error("URL devices need --url <http(s)://host:port>");
    const tokenEnv = values.get("token-env");
    return { name, kind: "url", port, url, ...(tokenEnv ? { token_env: tokenEnv } : {}) };
  }
  throw Error(`Unknown device type "${type}"; choose local, ssh, exe-dev, docker, or url`);
}

async function availablePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  if (!address || typeof address === "string") throw Error("Could not allocate a Docker port");
  const port = address.port;
  await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  return port;
}

async function add(id: string, type: string, parsed: ParsedArgs) {
  const file = networkFile();
  const document = readNetworkDocument(file);
  const devices = document.devices!;
  if (devices[id]) throw Error(`${id} already exists in ${file}; use fleet device edit ${id} or remove it first`);
  const values = new Map(parsed.values);
  if (type === "docker" && !values.has("port")) values.set("port", String(await availablePort()));
  if (type === "docker" && !values.has("desktop-port")) values.set("desktop-port", String(await availablePort()));
  const entry = deviceEntry(type, id, values);
  if (type === "ssh" && !values.has("service")) entry.service = await sshService(String(entry.ssh));
  const next = { ...document, devices: { ...devices, [id]: entry } };
  const text = stringify(next, { lineWidth: 110 });
  parseNetworkConfig(text, file);
  const config = parseNetworkConfig(text, file);
  const device = config.devices[id]!;
  const forceAttach = parsed.switches.has("attach");
  const reachable = type !== "url" && type !== "docker" && await fetch(`${device.url}/healthz`, { signal: AbortSignal.timeout(2500) })
    .then((response) => response.status === 200)
    .catch(() => false);
  const dockerFound = type === "docker"
    ? await run("docker", ["inspect", "--format", "{{ index .Config.Labels \"meall.fleet.device\" }}", `meall-fleet-${id}`], { allowFail: true })
    : undefined;
  const dockerManaged = dockerFound?.code === 0 && dockerFound.stdout.trim() === id;
  const attach = forceAttach || reachable || dockerManaged || type === "url";
  if (attach && type !== "url" && device.kind !== "local" && device.kind !== "ssh" && device.kind !== "exe-dev" && device.kind !== "docker")
    throw Error(`${id}: cannot attach this device kind`);
  if (attach && !reachable && type !== "url" && !dockerManaged && !forceAttach)
    throw Error(`${id}: endpoint is not responding; refusing to overwrite. Use --attach to attempt attachment or verify the URL.`);
  if (!attach) {
    if (device.kind === "docker") requireDockerBuildInputs(deploymentRoot(config));
    else if (device.kind === "exe-dev") requireSourceDeployInputs(deploymentRoot(config), device.service);
  }
  const backup = writeNetworkDocument(file, next);
  const registry = new NetworkRegistry();
  try {
    syncConfigToRegistry(config, registry);
    let args: string[] = [];
    if (type === "url") {
      const tokenFile = parsed.values.get("token-file");
      const token = tokenFile || (device.tokenEnv && process.env[device.tokenEnv])
        ? undefined
        : await readHidden(`Token for ${id} (hidden input): `);
      if (token) registry.setToken(id, token.trim());
      if (tokenFile) args = ["--token-file", callerPath(tokenFile)];
    }
    await runDeviceAdd(device, attach ? "attach" : "provision", { config, registry, args, log: console.log });
    console.log(`Added ${id} (${device.kind}); ${attach ? "existing core attached" : "core installed"} and online.`);
  } catch (error) {
    console.error(`Device definition saved in ${file}, but attach/install failed. Retry with: ./fleet device start ${id}`);
    throw error;
  } finally { registry.close(); }
}

async function confirm(id: string, action: string, yes: boolean) {
  if (yes) return;
  const answer = await readHidden(`This will ${action}. Type ${id} to confirm: `);
  if (answer !== id) throw Error("Cancelled");
}

async function remove(id: string, parsed: ParsedArgs) {
  const file = networkFile();
  const document = readNetworkDocument(file);
  const entry = document.devices?.[id] as Record<string, unknown> | undefined;
  const config = loadNetworkConfig(process.env.FLEET_INVOKE_DIR ?? process.cwd());
  const device = config.devices[id];
  const registry = new NetworkRegistry();
  try {
    const destroy = parsed.switches.has("destroy");
    const uninstall = parsed.switches.has("uninstall");
    const stop = parsed.switches.has("stop");
    const purge = parsed.switches.has("purge");
    if (purge && !destroy && !uninstall) throw Error("--purge requires --destroy or --uninstall");
    if ([destroy, uninstall, stop].filter(Boolean).length > 1) throw Error("Choose only one of --stop, --uninstall, or --destroy");
    if (!destroy && !uninstall && !stop) {
      if (!detachNetworkDevice(file, registry, id)) throw Error(`Unknown device: ${id}`);
      console.log(`Removed ${id} from this Fleet network; running core and data were left intact.`);
      return;
    }
    if (destroy) {
      if (!device || !(device.kind === "docker" || device.kind === "exe-dev"))
        throw Error("--destroy is supported only for Docker and exe.dev managed devices");
      if (purge && device.kind !== "docker") throw Error("--purge is supported only for Docker; exe.dev destruction removes its VM disk");
      await confirm(id, `destroy the ${device.kind} core${purge ? " and permanently erase its data" : ""}`, parsed.switches.has("yes"));
      const args = [...(parsed.switches.has("yes") ? ["--yes"] : []), ...(purge ? ["--purge"] : [])];
      await drivers[device.kind].destroy?.(device, { config, registry, args, log: console.log });
    } else if (uninstall) {
      if (!device || device.kind === "url" || device.kind === "docker")
        throw Error("--uninstall is supported for local, SSH, and exe.dev cores; use --destroy for Docker");
      await confirm(id, `uninstall the ${device.kind} service and code${purge ? " and permanently erase its data" : ""}`, parsed.switches.has("yes"));
      await drivers[device.kind].uninstall?.(device, { config, registry, args: purge ? ["--purge"] : [], log: console.log });
    } else if (stop) {
      if (!device || device.kind === "url") throw Error("This device has no Fleet-managed service to stop");
      await drivers[device.kind].down?.(device, { config, registry, args: [], log: console.log });
    }
    if (entry) {
      delete document.devices![id];
      writeNetworkDocument(file, document);
      syncConfigToRegistry(parseNetworkConfig(stringify(document), file), registry);
    }
    if (!registry.remove(id) && !entry) throw Error(`Unknown device: ${id}`);
    console.log(`Removed ${id} from this Fleet network${destroy ? "; core destruction requested" : uninstall ? `; service/code uninstalled${purge ? " and data erased" : ", data retained"}` : "; running core/data were left intact unless --stop was used"}.`);
  } finally { registry.close(); }
}

async function edit(id: string, parsed: ParsedArgs) {
  const file = networkFile();
  const document = readNetworkDocument(file);
  const registry = new NetworkRegistry();
  try {
    let entry = document.devices?.[id] as Record<string, unknown> | undefined;
    if (!entry) {
      const row = registry.get(id);
      if (!row) throw Error(`Unknown device: ${id}`);
      entry = { kind: "url", name: row.name, url: row.url };
      document.devices![id] = entry;
    }
    if (entry.kind === "docker" && parsed.values.has("port") && !parsed.values.has("url") && typeof entry.url === "string") {
      const url = new URL(entry.url);
      const oldPort = String(entry.port ?? 4780);
      if ((url.port || (url.protocol === "https:" ? "443" : "80")) === oldPort) {
        url.port = parsed.values.get("port")!;
        entry.url = url.toString().replace(/\/+$/, "");
      }
    }
    for (const key of ["url", "name", "ssh", "service", "docker-bind", "port", "desktop-port"] as const) {
      const value = parsed.values.get(key);
      if (value !== undefined) entry[key === "docker-bind" ? "docker_bind" : key === "desktop-port" ? "desktop_port" : key] = value;
    }
    const text = stringify(document, { lineWidth: 110 });
    const config = parseNetworkConfig(text, file);
    const updated = config.devices[id]!;
    const recreateDocker = updated.kind === "docker"
      && ["docker-bind", "port", "desktop-port"].some((key) => parsed.values.has(key));
    if (recreateDocker) requireDockerBuildInputs(deploymentRoot(config));
    const backup = writeNetworkDocument(file, document);
    syncConfigToRegistry(config, registry);
    const tokenFile = parsed.values.get("token-file");
    if (updated.kind === "url" && tokenFile) registry.setToken(id, readFileSync(callerPath(tokenFile), "utf8").trim());
    if (recreateDocker) {
      await drivers.docker.destroy!(updated, { config, registry, args: [], log: console.log });
      await drivers.docker.up!(updated, { config, registry, args: [], log: console.log });
    }
    if (backup) console.log(`Previous network file backed up to ${backup}`);
    console.log(`Updated ${id} in ${file}. Current URL: ${updated.url}`);
  } finally { registry.close(); }
}
async function start(id: string) {
  const config = loadNetworkConfig(process.env.FLEET_INVOKE_DIR ?? process.cwd());
  const device = config.devices[id];
  if (!device) throw Error(`Unknown device: ${id}`);
  const registry = new NetworkRegistry();
  try {
    syncConfigToRegistry(config, registry);
    const secret = resolve(desktopSecretPath(id));
    const desktopPasswordFile = device.kind === "docker" && existsSync(secret) ? secret : undefined;
    await drivers[device.kind].up?.(device, { config, registry, args: [], log: console.log, desktopPasswordFile });
  } finally { registry.close(); }
}
async function update(id: string) {
  const config = loadNetworkConfig(process.env.FLEET_INVOKE_DIR ?? process.cwd());
  const device = config.devices[id];
  if (!device) throw Error(`Unknown device: ${id}`);
  if (device.kind === "url") throw Error(`${id} is URL-managed; Fleet cannot update its installation`);
  const registry = new NetworkRegistry();
  try {
    syncConfigToRegistry(config, registry);
    const step = drivers[device.kind].update;
    if (!step) throw Error(`Core updates are unsupported for ${device.kind}`);
    await step(device, { config, registry, args: [], log: console.log });
    try {
      await run(resolve(config.root, "fleet"), ["service", "update", "--if-installed"], {
        cwd: config.root,
        timeoutMs: 900_000,
        echo: true,
      });
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      throw Error(`${id}: core updated, but the local Web UI refresh failed: ${detail}`);
    }
  } finally { registry.close(); }
}

export function resolveLocalProviderDevice(config: ReturnType<typeof loadNetworkConfig>, target: string) {
  const locals = Object.values(config.devices).filter((device) => device.kind === "local");
  if (target === "local") {
    if (locals.length !== 1)
      throw Error(locals.length ? `Multiple local cores are configured: ${locals.map((device) => device.id).join(", ")}` : "No local core is configured");
    return locals[0]!;
  }
  const device = config.devices[target];
  return device?.kind === "local" ? device : undefined;
}


async function ensureLocalDevice(requested?: string) {
  const config = tryLoadNetworkConfig(process.env.FLEET_INVOKE_DIR ?? process.cwd());
  const locals = Object.values(config?.devices ?? {}).filter((device) => device.kind === "local");
  if (locals.length > 1)
    throw Error(`Multiple local cores are configured (${locals.map((device) => device.id).join(", ")}); resolve them before installing Fleet`);
  const id = requested ?? locals[0]?.id ?? "workstation";
  const existing = config?.devices[id];
  if (existing && existing.kind !== "local")
    throw Error(`${id} is already configured as ${existing.kind}, not local`);
  if (locals.length === 1 && locals[0]!.id !== id)
    throw Error(`Local core ${locals[0]!.id} already exists; use --name ${locals[0]!.id} or remove it first`);
  console.log(`Local core ${id}: ${existing ? "updating" : "installing"}`);
  if (existing) await update(id);
  else await add(id, "local", { positional: [], values: new Map(), switches: new Set() });
}

async function removeLocalDevice(requested?: string, purge = false) {
  const config = tryLoadNetworkConfig(process.env.FLEET_INVOKE_DIR ?? process.cwd());
  const locals = Object.values(config?.devices ?? {}).filter((device) => device.kind === "local");
  if (!locals.length) {
    console.log("No configured local core; remote devices were left untouched.");
    return;
  }
  if (locals.length > 1)
    throw Error(`Multiple local cores are configured (${locals.map((device) => device.id).join(", ")}); resolve them before uninstalling Fleet`);
  const id = requested ?? locals[0]!.id;
  const selected = config?.devices[id];
  if (!selected) throw Error(`Unknown local core: ${id}`);
  if (selected.kind !== "local") throw Error(`${id} is ${selected.kind}, not a local core`);
  const switches = new Set(["uninstall", "yes"]);
  if (purge) switches.add("purge");
  await remove(id, { positional: [id], values: new Map(), switches });
}



export async function deviceCommand(args: string[]) {
  return withNetworkMutation(networkFile(), () => dispatchDeviceCommand(args));
}

async function dispatchDeviceCommand(args: string[]) {
  const [action, ...rest] = args;
  const parsed = parseArgs(rest);
  if (action === "ensure-local") {
    const id = parsed.positional[0] ?? parsed.values.get("name");
    return ensureLocalDevice(id);
  }
  if (action === "remove-local") {
    const id = parsed.positional[0] ?? parsed.values.get("name");
    return removeLocalDevice(id, parsed.switches.has("purge"));
  }
  if (action === "update") {
    const [id] = parsed.positional;
    if (!id) throw Error("Usage: fleet device update <name>");
    return update(id);
  }
  if (action === "add") {
    const [type, id] = parsed.positional;
    if (!type || !id) throw Error("Usage: fleet device add local|ssh|exe-dev|docker|url <name> [--attach] [options]");
    return add(id, type === "other" ? "url" : type, parsed);
  }
  if (action === "start") {
    const [id] = parsed.positional;
    if (!id) throw Error("Usage: fleet device start <name>");
    return start(id);
  }
  if (action === "edit") {
    const [id] = parsed.positional;
    if (!id) throw Error("Usage: fleet device edit <name> [--url URL] [--name NAME]");
    return edit(id, parsed);
  }
  if (action === "remove") {
    const [id] = parsed.positional;
    if (!id) throw Error("Usage: fleet device remove <name> [--stop|--uninstall [--purge]|--destroy [--purge]] [--yes]");
    return remove(id, parsed);
  }
  throw Error("Usage: fleet device add|update|start|edit|remove ...");
}
