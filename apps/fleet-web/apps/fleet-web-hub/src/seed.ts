// At boot: load fleet-network.yaml (if any) into the registry. The UI never edits devices;
// `npm --prefix apps/fleet-sdk run net -- register <id>` sets their tokens.
import { tryLoadNetworkConfig, syncConfigToRegistry } from "../../../../fleet-sdk/src/node/config.js";
import type { NetworkRegistry } from "../../../../fleet-sdk/src/node/registry.js";

export function seedFromConfig(registry: NetworkRegistry, start: string) {
  const config = tryLoadNetworkConfig(start);
  if (!config) return undefined;
  syncConfigToRegistry(config, registry);
  return config.file;
}
