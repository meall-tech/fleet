// VAPID key bootstrap (#95). The hub is the push server, so it owns one
// application server keypair. Keys are generated on first run into the hub
// data directory (FLEET_HOME) and persisted there, so they survive redeploys;
// FLEET_VAPID_PUBLIC_KEY / FLEET_VAPID_PRIVATE_KEY override the file, e.g. to
// pin a keypair across container rebuilds.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

export interface VapidKeys {
  publicKey: string;
  privateKey: string;
}

const SUBJECT = process.env.FLEET_VAPID_SUBJECT ?? "mailto:operator@fleet.local";

let generate: ((subject?: string) => VapidKeys) | undefined;
try {
  // Loaded lazily so environments without web-push keep working for tests of
  // everything else. web-push is CommonJS: its API lives on module.exports.
  const mod = (await import("web-push")) as unknown as {
    default?: { generateVAPIDKeys?: (subject?: string) => VapidKeys };
    generateVAPIDKeys?: (subject?: string) => VapidKeys;
  };
  generate = mod.generateVAPIDKeys ?? mod.default?.generateVAPIDKeys;
} catch {
  generate = undefined;
}

/**
 * Resolve the VAPID keypair. Priority: environment pair (both variables
 * required together), then the persisted file, then a freshly generated pair
 * written to `<dataDir>/push-vapid.json`.
 */
export function loadVapidKeys(dataDir: string, env: NodeJS.ProcessEnv = process.env): VapidKeys {
  const publicKey = env.FLEET_VAPID_PUBLIC_KEY;
  const privateKey = env.FLEET_VAPID_PRIVATE_KEY;
  if (publicKey !== undefined || privateKey !== undefined) {
    if (!publicKey || !privateKey)
      throw Error("FLEET_VAPID_PUBLIC_KEY and FLEET_VAPID_PRIVATE_KEY must be set together.");
    return { publicKey, privateKey };
  }
  const file = join(dataDir, "push-vapid.json");
  if (existsSync(file)) {
    try {
      const saved = JSON.parse(readFileSync(file, "utf8")) as Partial<VapidKeys>;
      if (typeof saved.publicKey === "string" && typeof saved.privateKey === "string")
        return { publicKey: saved.publicKey, privateKey: saved.privateKey };
    } catch {
      /* regenerate below */
    }
  }
  if (!generate) throw Error("web-push is not installed; cannot generate VAPID keys");
  const keys = generate(SUBJECT);
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  writeFileSync(file, JSON.stringify(keys, null, 2), { mode: 0o600 });
  return keys;
}
