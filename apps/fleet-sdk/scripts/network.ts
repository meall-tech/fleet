import type { DeviceKind } from "../src/api.js";
import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { parse, stringify } from "yaml";
import { parseNetworkConfig, tryLoadNetworkConfig, syncConfigToRegistry } from "../src/node/config.js";
import { readNetworkDocument, writeNetworkDocument } from "../src/node/config-file.js";
import { NetworkRegistry, validateToken, DEVICE_KINDS } from "../src/node/registry.js";
import { openNetworkBundle, sealNetworkBundle } from "../src/node/transfer.js";
import { readHidden } from "../src/node/secret-prompt.js";

const FORMAT = "meall-fleet-network";
const VERSION = 1;
interface DeviceExport { id: string; name: string; kind: string; url: string; source: string; token: string | null }
interface Bundle { format: string; version: number; network: string; devices: DeviceExport[] }

function networkFile() {
  if (process.env.FLEET_NETWORK_FILE) return resolve(process.env.FLEET_NETWORK_FILE);
  const start = process.env.FLEET_INVOKE_DIR ?? process.cwd();
  return resolve(tryLoadNetworkConfig(start)?.file ?? resolve(start, "fleet-network.yaml"));
}
function callerPath(path: string) { return resolve(process.env.FLEET_INVOKE_DIR ?? process.cwd(), path); }
function readPassphraseFile(path: string) { return readFileSync(callerPath(path), "utf8").replace(/\r?\n$/, ""); }
async function passphrase(values: Map<string, string>, confirm: boolean) {
  const path = values.get("passphrase-file");
  if (path) return readPassphraseFile(path);
  const first = await readHidden("Bundle passphrase (12+ characters; hidden input): ");
  if (confirm) {
    const second = await readHidden("Repeat bundle passphrase: ");
    if (first !== second) throw Error("Passphrases do not match");
  }
  return first;
}
function parseArgs(args: string[]) {
  const values = new Map<string, string>();
  const flags = new Set<string>();
  const positional: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    if (!arg.startsWith("--")) { positional.push(arg); continue; }
    const [key, embedded] = arg.slice(2).split(/=(.*)/s, 2);
    if (key === "force" || key === "keep-existing") flags.add(key);
    else {
      const value = embedded ?? args[++i];
      if (!value || value.startsWith("--")) throw Error(`--${key} needs a value`);
      values.set(key, value);
    }
  }
  return { values, flags, positional };
}
function decodeBundle(value: unknown): Bundle {
  if (!value || typeof value !== "object") throw Error("Invalid Fleet network bundle");
  const bundle = value as Partial<Bundle>;
  if (bundle.format !== FORMAT || bundle.version !== VERSION || typeof bundle.network !== "string" || !Array.isArray(bundle.devices))
    throw Error("Unsupported Fleet network bundle format or version");
  parseNetworkConfig(bundle.network);
  for (const device of bundle.devices) {
    if (!device || typeof device !== "object" || typeof device.id !== "string" || typeof device.name !== "string" ||
        typeof device.url !== "string" || !DEVICE_KINDS.includes(device.kind as DeviceKind) ||
        (device.token !== null && typeof device.token !== "string")) throw Error("Invalid device entry in Fleet network bundle");
    if (device.token) validateToken(device.token);
  }
  return bundle as Bundle;
}

async function exportNetwork(args: string[]) {
  const { positional, values, flags } = parseArgs(args);
  const destination = callerPath(positional[0] ?? "fleet-network.fleetbundle");
  if (existsSync(destination) && !flags.has("force")) throw Error(`${destination} exists; use --force to replace it`);
  const file = networkFile();
  const config = tryLoadNetworkConfig(process.env.FLEET_INVOKE_DIR ?? process.cwd());
  const registry = new NetworkRegistry();
  try {
    if (config) syncConfigToRegistry(config, registry);
    const payload: Bundle = {
      format: FORMAT,
      version: VERSION,
      network: existsSync(file) ? readFileSync(file, "utf8") : stringify({ defaults: { port: 4780 }, devices: {} }),
      devices: registry.list().map(({ id, name, kind, url, source, token }) => ({ id, name, kind, url, source, token })),
    };
    const encrypted = sealNetworkBundle(payload, await passphrase(values, true));
    writeFileSync(destination, `${encrypted}\n`, { mode: 0o600, flag: flags.has("force") ? "w" : "wx" });
    chmodSync(destination, 0o600);
    console.log(`Encrypted network exported to ${destination} (${payload.devices.length} devices). Provider credentials and workspaces stay on their cores.`);
  } finally { registry.close(); }
}

async function importNetwork(args: string[]) {
  const { positional, values, flags } = parseArgs(args);
  const [sourceArg] = positional;
  if (!sourceArg) throw Error("Usage: fleet network import <bundle> [--passphrase-file FILE] [--keep-existing]");
  const encrypted = readFileSync(callerPath(sourceArg), "utf8");
  const bundle = decodeBundle(openNetworkBundle(encrypted, await passphrase(values, false)));
  const file = networkFile();
  const document = readNetworkDocument(file);
  const incoming = parse(bundle.network) as Record<string, unknown>;
  const incomingDevices = (incoming.devices ?? {}) as Record<string, unknown>;
  const existingDevices = document.devices!;
  const importedIds = new Set<string>();
  for (const [id, entry] of Object.entries(incomingDevices)) {
    if (flags.has("keep-existing") && existingDevices[id]) continue;
    existingDevices[id] = entry;
    importedIds.add(id);
  }
  document.defaults = { ...(document.defaults as Record<string, unknown>), ...((incoming.defaults ?? {}) as Record<string, unknown>) };
  const text = stringify(document, { lineWidth: 110 });
  const config = parseNetworkConfig(text, file);
  const backup = writeNetworkDocument(file, document);
  const registry = new NetworkRegistry();
  try {
    syncConfigToRegistry(config, registry);
    for (const imported of bundle.devices) {
      const existing = registry.get(imported.id);
      const wasConfig = Boolean(config.devices[imported.id]);
      if (flags.has("keep-existing") && existing && !importedIds.has(imported.id)) continue;
      if (!wasConfig) registry.upsert({
        id: imported.id, name: imported.name, kind: imported.kind as DeviceKind,
        url: imported.url, source: "ui",
      });
      const current = registry.get(imported.id);
      if (current) registry.setToken(imported.id, imported.token);
    }
    if (backup) console.log(`Previous network file backed up to ${backup}`);
    console.log(`Imported ${bundle.devices.length} device records into ${file}. Check/edit endpoints with ./fleet device edit <name> --url URL, then run ./fleet status.`);
  } finally { registry.close(); }
}

export async function networkCommand(args: string[]) {
  const [action, ...rest] = args;
  if (action === "export") return exportNetwork(rest);
  if (action === "import") return importNetwork(rest);
  throw Error("Usage: fleet network export [FILE] [--force] | import FILE [--keep-existing]");
}
