import { NetworkRegistry, normalizeUrl, type DeviceRow, type DeviceInput } from "../../../fleet-sdk/src/node/registry.js";

type Registry = Pick<NetworkRegistry, "list" | "get" | "upsert">;

/** Never adopt a conflicting registry identity or replace an existing secret. */
export function registerInstalledLocalCore(registry: Registry, url: string, token: string): string {
  const normalized = normalizeUrl(url);
  const endpoint = registry.list().find(row => row.url === normalized);
  if (endpoint) {
    if (endpoint.token !== token) throw Error(`Device ${endpoint.id} already uses ${normalized} with different credentials; attach it explicitly instead.`);
    return endpoint.id;
  }
  if (registry.get("local")) throw Error('Device id "local" already belongs to another endpoint; attach this core explicitly in the Web UI.');
  const row: DeviceRow = registry.upsert({ id: "local", name: "Local core", kind: "local", url: normalized, token, source: "ui" } satisfies DeviceInput);
  return row.id;
}
