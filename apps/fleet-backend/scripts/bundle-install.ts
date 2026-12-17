import { resolve } from "node:path";
import { DpiClient } from "../../fleet-sdk/src/client.js";
import { loadNetworkConfig, syncConfigToRegistry } from "../../fleet-sdk/src/node/config.js";
import { NetworkRegistry } from "../../fleet-sdk/src/node/registry.js";
import { resolveLocalProviderDevice } from "../../fleet-sdk/scripts/device.js";
import { installBundlePacks, loadBundle } from "../src/pack-bundle.js";

const usage = "fleet core pack bundle-install TARGET [--bundle-dir DIR] [--refresh] [--json]";

export async function bundleInstallCommand(argv: string[]) {
  const [target, ...raw] = argv;
  if (!target) throw new Error(`Usage: ${usage}`);
  let bundleDir: string | undefined, json = false, refresh = false;
  for (let i = 0; i < raw.length; i++) {
    const arg = raw[i]!;
    if (arg === "--json") json = true;
    else if (arg === "--bundle-dir") { bundleDir = raw[++i]; if (!bundleDir || bundleDir.startsWith("--")) throw new Error("--bundle-dir needs a value"); }
    else if (arg === "--refresh") refresh = true;
    else throw new Error(`Unknown option: ${arg}`);
  }
  const invokeDir = process.env.FLEET_INVOKE_DIR ?? process.cwd();
  const config = loadNetworkConfig(invokeDir);
  const registry = new NetworkRegistry();
  syncConfigToRegistry(config, registry);
  const local = resolveLocalProviderDevice(config, target);
  const id = local?.id ?? target;
  const record = registry.get(id);
  if (!record?.token) throw new Error(`No authenticated device "${target}" in ${config.file}`);
  const client = new DpiClient(record.url, record.token);
  const { dir, manifest } = await loadBundle(bundleDir);
  const packs = await client.packs();
  const installed = packs.filter((pack) => pack.active || pack.lifecycle === "active").map((pack) => pack.id);
  const result = await installBundlePacks(dir, manifest, (archive) => client.installPack(new Uint8Array(archive)), (bundleId) =>
    packs.some((pack) => pack.id === bundleId), "throw",
    refresh ? (archive) => client.installPack(new Uint8Array(archive), { refresh: true }) : undefined,
    refresh ? (bundleId) => packs.find((pack) => pack.id === bundleId)?.archiveSha256 : undefined);
  const activated = result.installed.filter((bundleId) => installed.includes(bundleId));
  if (json) return console.log(JSON.stringify(result, null, 2));
  console.log(`Core pack bundle on ${target} (${dir}):`);
  if (result.installed.length) console.log(`  Installed inactive: ${result.installed.join(", ")}`);
  if (result.upgraded.length) console.log(`  Upgraded (explicit refresh): ${result.upgraded.join(", ")}`);
  if (result.present.length) console.log(`  Already installed (left untouched): ${result.present.join(", ")}`);
  if (result.skipped.length) console.log(`  Skipped (missing archives): ${result.skipped.join(", ")}`);
  if (activated.length) console.log(`  Note: previously activated on this core (left active): ${activated.join(", ")}`);
  console.log("  Enable packs per device/agent in the Extend panel.");
}
