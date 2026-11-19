// Network ops CLI behind every `just` recipe. Reads fleet-network.yaml, dispatches to the driver
// for the device's kind. Usage: net <verb> [device] [args...]
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { DpiClient } from "../src/client.js";
import { DpiError } from "../src/errors.js";
import { loadNetworkConfig, syncConfigToRegistry, type NetDevice } from "../src/node/config.js";
import { drivers, type DriverContext, type Verb } from "../src/node/drivers.js";
import { NetworkRegistry } from "../src/node/registry.js";
import { deviceCommand, resolveLocalProviderDevice } from "./device.js";
import { networkCommand } from "./network.js";
import { coreCommand } from "./core.js";

const [verb = "help", id, ...args] = process.argv.slice(2);
const log = (line: string) => console.log(line);
const fail = (message: string): never => {
  console.error(`net: ${message}`);
  process.exit(1);
};

const HELP = `net <verb> [device] [args]
  ls | status [device]       devices from fleet-network.yaml (+ Fleet TUI --save), probed live
  ids                        device ids from fleet-network.yaml, one per line
  up <device>                every step the device's kind supports (idempotent)
  create | provision | deploy | env | service | expose | register <device>
  restart | down | logs <device> [lines]
  rotate <device>            new token on the device, restart, re-register
  destroy <device> [--yes] [--purge]  direct Docker/exe.dev driver action; prefer device remove --destroy
  probe-unauth <device>      /healthz must be 200 and /v1/device without a token 401
  pack install|list|activate|deactivate|uninstall TARGET [FILE|PACK_ID]`;

async function probe(url: string, token: string | null) {
  if (!token) return { status: "unauthorized", detail: "no token (register with fleet-sdk net)" };
  try {
    const info = await new DpiClient(url, token).device({ timeoutMs: 5000 });
    const tree = await new DpiClient(url, token).tree();
    return { status: "online", detail: `${info.name} uid ${info.uid.slice(0, 8)} api v${info.apiVersion} ${tree.sessions.length} sessions` };
  } catch (e) {
    const err = e as DpiError;
    return { status: err.code === "unauthorized" ? "unauthorized" : "offline", detail: err.message };
  }
}

async function main() {
  if (verb === "help" || verb === "--help") return console.log(HELP);
  if (verb === "device") return deviceCommand([...(id ? [id] : []), ...args]);
  if (verb === "network") return networkCommand([...(id ? [id] : []), ...args]);
  if (verb === "core") return coreCommand([...(id ? [id] : []), ...args]);
  const config = loadNetworkConfig(process.env.FLEET_INVOKE_DIR ?? process.cwd());
  const registry = new NetworkRegistry();
  syncConfigToRegistry(config, registry);
  if (verb === "pack") {
    const [target, value] = args;
    if (!target) fail("pack needs a target device. Usage: net pack install|list|activate|deactivate|uninstall TARGET [FILE|PACK_ID]");
    const localDevice = resolveLocalProviderDevice(config, target);
    const targetId = localDevice?.id ?? target;
    const device = registry.get(targetId) ?? fail(`No device "${target}" in ${config.file}`);
    const client = new DpiClient(device.url, device.token ?? undefined);
    if (id === "install") {
      if (!value) fail("pack install needs a ZIP path");
      const pack = await client.installPack(new Uint8Array(readFileSync(resolve(process.env.FLEET_INVOKE_DIR ?? process.cwd(), value))));
      console.log(`Installed · inactive\n  ${pack.title} (${pack.id}) v${pack.version}\n  ${pack.description}\n  Review the archive before activation; backend and UI code run with core/client privileges.`);
    } else if (id === "list") {
      const packs = await client.packs();
      console.log(`MeAll Fleet · Packs on ${target} (${packs.length})`);
      for (const pack of packs) {
        const state = pack.activation === "agent" ? "per-agent" : pack.active ? "active" : "inactive";
        console.log(`  ${state.padEnd(10)} ${pack.id}  v${pack.version}  ${pack.title}${pack.builtIn ? " · built in" : ""}`);
      }
    } else {
      if (!value) fail(`pack ${id} needs a pack ID`);
      if (id === "activate") {
        const result = await client.activatePack(value);
        console.log(`Activated ${result.id}. Backend code is now running; UI code loads for connected clients.`);
      } else if (id === "deactivate") {
        const result = await client.deactivatePack(value);
        console.log(`Deactivated ${result.id}; installed files retained.`);
      } else if (id === "uninstall") {
        const result = await client.uninstallPack(value);
        console.log(`Uninstalled ${result.id}; pack data outside the installed archive is retained.`);
      } else fail(`Unknown pack operation "${id}"`);
    }
    return;
  }
  if (verb === "ids") return console.log(Object.keys(config.devices).join("\n"));
  if (verb === "ls" || verb === "status") {
    const rows = registry.list().filter((d) => !id || d.id === id);
    const results = await Promise.all(rows.map((d) => probe(d.url, d.token)));
    const width = Math.max(4, ...rows.map((d) => d.id.length));
    for (const [i, d] of rows.entries()) {
      const r = results[i];
      registry.recordStatus(d.id, { status: r.status as "online", error: r.status === "online" ? null : r.detail, ...(r.status === "online" ? { seenAt: Date.now() } : {}) });
      console.log(`${d.id.padEnd(width)}  ${d.kind.padEnd(7)}  ${r.status.padEnd(12)}  ${d.url}  ${r.detail}`);
    }
    if (results.some((r) => r.status !== "online")) process.exitCode = 2;
    return;
  }
  if (!id) fail(`${verb} needs a device id. Devices: ${Object.keys(config.devices).join(", ")}`);
  const device: NetDevice = config.devices[id] ?? fail(`No device "${id}" in ${config.file}. Devices: ${Object.keys(config.devices).join(", ")}`);
  if (verb === "probe-unauth") {
    const health = await fetch(`${device.url}/healthz`).then((r) => r.status).catch(() => 0);
    const anon = await fetch(`${device.url}/v1/device`).then((r) => r.status).catch(() => 0);
    console.log(`${id}: /healthz ${health}, /v1/device without token ${anon}`);
    if (health !== 200 || anon !== 401) process.exitCode = 1;
    return;
  }
  const driver = drivers[device.kind];
  const step = driver[verb as Verb];
  if (!step) fail(`"${verb}" is not supported for kind ${device.kind}. Supported: ${Object.keys(driver).join(", ")}`);
  const ctx: DriverContext = { config, registry, args, log };
  await step!(device, ctx);
}

main().catch((e) => fail(e instanceof Error ? e.message : String(e)));
