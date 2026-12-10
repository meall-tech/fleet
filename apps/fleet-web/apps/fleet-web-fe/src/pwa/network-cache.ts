// Issue #121 operator design round: the last successfully loaded network
// snapshot, persisted so an offline boot (or a hub that died mid-session) can
// still show the workspace from cached data instead of an empty shell.
// Presentation-support storage only: never credentials, never conversation
// content — just the same device/session summaries the hub already streams.
import type { NetworkDevice } from "@sdk/api";

const KEY = "fleet.network-cache";
const VERSION = 1;

export interface CachedNetwork {
  v: number;
  configFile?: string;
  savedAt: number;
  devices: NetworkDevice[];
}

/** Read the cached snapshot; undefined when absent, corrupt or stale-versioned. Never throws. */
export function readNetworkCache(storage: Pick<Storage, "getItem"> = localStorage): CachedNetwork | undefined {
  try {
    const raw = storage.getItem(KEY);
    if (!raw) return undefined;
    const parsed = JSON.parse(raw) as CachedNetwork;
    if (
      parsed &&
      parsed.v === VERSION &&
      Array.isArray(parsed.devices) &&
      parsed.devices.every((d) => d && typeof d.id === "string")
    )
      return parsed;
  } catch {
    /* corrupt entry behaves like no cache */
  }
  return undefined;
}

/** Persist the snapshot after a successful load. Best effort: private modes and
 * full quotas just mean no offline fallback, never a user-facing failure. */
export function saveNetworkCache(
  devices: NetworkDevice[],
  configFile?: string,
  storage: Pick<Storage, "setItem"> = localStorage,
): void {
  try {
    const snapshot: CachedNetwork = { v: VERSION, configFile, savedAt: Date.now(), devices };
    storage.setItem(KEY, JSON.stringify(snapshot));
  } catch {
    /* storage unavailable: the live path is unaffected */
  }
}
