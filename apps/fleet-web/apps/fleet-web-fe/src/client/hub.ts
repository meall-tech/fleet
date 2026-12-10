// Commands. Device calls go through the hub proxy (it injects the token, so the browser never
// holds one); status checks and UI state go to the hub itself.
import { DpiClient } from "@sdk/client";
import { DpiError } from "@sdk/errors";
import type { ErrorCode, NetworkDevice } from "@sdk/api";

export const deviceClient = (id: string) => new DpiClient(`/api/devices/${encodeURIComponent(id)}`);

async function call<T>(method: string, path: string, body?: unknown, key?: string): Promise<T> {
  const r = await fetch(`/api${path}`, {
    method,
    headers: {
      ...(body === undefined ? {} : { "content-type": "application/json" }),
      ...(key ? { authorization: `Bearer ${key}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await r.json().catch(() => undefined);
  if (!r.ok) {
    const error = (data as { error?: { code?: ErrorCode; message?: string } } | undefined)?.error;
    throw new DpiError(
      error?.code ?? "internal",
      error?.message ?? `${r.status} ${r.statusText}`,
      r.status,
    );
  }
  return data as T;
}

export interface ProvisionStatus {
  input: { id: string; kind: "docker" | "exe-dev" };
  state: string;
  definitionSaved: boolean;
  message?: string;
  ports?: { port: number; desktopPort?: number };
}

export const hub = {
  desktop: (id: string, key: string, reveal: boolean) =>
    call<{ url?: string; password?: string; passwordAvailable?: boolean }>(
      "POST",
      "/network/management/desktop",
      { id, reveal },
      key,
    ),
  provision: (body: unknown, key: string) =>
    call<ProvisionStatus>("POST", "/network/management/provision", body, key),
  provisionStatus: (operation: string, key: string) =>
    call<ProvisionStatus>("POST", "/network/management/provision-status", { operation }, key),
  management: () => call<{ enabled: boolean; operatorKey?: string }>("GET", "/network/management"),
  attachDocker: (
    id: string,
    port: number,
    desktopPort: number,
    key: string,
    icon?: string,
  ) =>
    call<{ id: string }>(
      "POST",
      "/network/management/attach-docker",
      { id, port, desktopPort, ...(icon ? { icon } : {}) },
      key,
    ),
  dockerPower: (id: string, paused: boolean, key: string) =>
    call<{ id: string; paused: boolean }>(
      "POST",
      "/network/management/docker-power",
      { id, paused },
      key,
    ),
  deleteDocker: (id: string, confirmation: string, key: string) =>
    call<{ id: string; warnings?: string[] }>("POST", "/network/management/docker-delete", { id, confirmation }, key),
  detach: (id: string, key: string) =>
    call<{ id: string }>("POST", "/network/management/detach", { id }, key),
  attachUrl: (id: string, url: string, token: string, key: string, icon?: string) =>
    call<{ id: string }>("POST", "/network/management/attach-url", { id, url, token, ...(icon ? { icon } : {}) }, key),
  /** Set or clear a device's icon descriptor (issue 127). */
  setDeviceIcon: (id: string, icon: string, key: string) =>
    call<{ id: string; icon: string | null }>(
      "POST",
      "/network/management/device-icon",
      { id, icon },
      key,
    ),
  network: () => call<{ configFile?: string; devices: NetworkDevice[] }>("GET", "/network"),
  /** Probe a device now. Devices themselves are configured in fleet-network.yaml, not here. */
  check: (id: string) =>
    call<NetworkDevice>("POST", `/devices/${encodeURIComponent(id)}/check`, {}),
  async uiGet<T>(key: string): Promise<T | undefined> {
    return ((await call<{ value: T | null }>("GET", `/ui-state/${encodeURIComponent(key)}`))
      .value ?? undefined) as T | undefined;
  },
  uiSet: (key: string, value: unknown) =>
    call<{ ok: true }>("PUT", `/ui-state/${encodeURIComponent(key)}`, { value }),
};

export const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
