import { shallowRef } from "vue";
import type { InstalledPack } from "@sdk/packs";

export type RuntimePack = InstalledPack;

export function packActivationBlocked(pack: RuntimePack): boolean {
  return pack.lifecycle === "draining" || !!pack.compatibilityDiagnostics?.length;
}

/** Draining runtimes retain their read/decision UI until recovery has finished. */
export function packUiAvailable(pack: RuntimePack, extensions: ReadonlySet<string>): boolean {
  if (pack.compatibilityDiagnostics?.length) return false;
  return pack.activation === "core"
    ? pack.active === true || pack.lifecycle === "draining"
    : pack.components.extensions.some((extension) => extensions.has(extension.id));
}

const packsByDevice = shallowRef(new Map<string, RuntimePack[]>());
const packLoads = new Map<string, Promise<RuntimePack[]>>();
const loadedDevices = shallowRef(new Set<string>());
const packErrors = shallowRef(new Map<string, string>());

export function devicePacks(deviceId?: string): RuntimePack[] {
  return deviceId ? packsByDevice.value.get(deviceId) ?? [] : [];
}

export function devicePacksLoaded(deviceId?: string): boolean {
  return !!deviceId && loadedDevices.value.has(deviceId);
}

export function devicePackError(deviceId?: string): string | undefined {
  return deviceId ? packErrors.value.get(deviceId) : undefined;
}

function recordLoad(deviceId: string, error?: string) {
  const loaded = new Set(loadedDevices.value);
  loaded.add(deviceId);
  loadedDevices.value = loaded;

  const errors = new Map(packErrors.value);
  if (error) errors.set(deviceId, error);
  else errors.delete(deviceId);
  packErrors.value = errors;
}

export function loadDevicePacks(deviceId: string): Promise<RuntimePack[]> {
  let loading = packLoads.get(deviceId);
  if (!loading) {
    loading = fetch(`/api/devices/${encodeURIComponent(deviceId)}/v1/packs`)
      .then(async (response) => {
        if (!response.ok) {
          const message =
            response.status === 404
              ? "This Fleet Core does not support packs. Update the core on this device to manage packs."
              : `Pack list request failed: ${response.status}`;
          throw new Error(message);
        }
        const packs = (await response.json()) as RuntimePack[];
        packsByDevice.value = new Map(packsByDevice.value).set(deviceId, packs);
        recordLoad(deviceId);
        return packs;
      })
      .catch((error: unknown) => {
        packsByDevice.value = new Map(packsByDevice.value).set(deviceId, []);
        recordLoad(deviceId, error instanceof Error ? error.message : String(error));
        return [];
      })
      .finally(() => packLoads.delete(deviceId));
    packLoads.set(deviceId, loading);
  }
  return loading;
}

export interface PackUiModule {
  panels?: Record<string, string>;
  transcriptRenderers?: Record<string, string>;
}

const modules = new Map<string, Promise<PackUiModule>>();
const resolved = shallowRef(new Map<string, PackUiModule>());

export function packUiUrl(deviceId: string, pack: RuntimePack): string | undefined {
  const entry = pack.runtime?.uiEntry;
  if (!entry) return undefined;
  return `/api/devices/${encodeURIComponent(deviceId)}/v1/packs/${encodeURIComponent(pack.id)}/assets/${entry.split("/").map(encodeURIComponent).join("/")}?v=${encodeURIComponent(pack.archiveSha256 ?? pack.version)}`;
}

export function loadPackUi(deviceId: string, pack: RuntimePack): Promise<PackUiModule> {
  if (pack.compatibilityDiagnostics?.length) return Promise.reject(new Error("Pack is incompatible with this Fleet runtime"));
  const url = packUiUrl(deviceId, pack);
  if (!url) return Promise.reject(new Error("Pack has no UI entry"));
  const key = `${pack.id}@${pack.version}:${url}`;
  let loading = modules.get(key);
  if (!loading) {
    loading = import(/* @vite-ignore */ url)
      .then((module: PackUiModule) => {
        resolved.value = new Map(resolved.value).set(key, module);
        return module;
      })
      .catch((error) => {
        modules.delete(key);
        throw error;
      });
    modules.set(key, loading);
  }
  return loading;
}

export function loadedPackUi(deviceId: string, pack: RuntimePack): PackUiModule | undefined {
  const url = packUiUrl(deviceId, pack);
  return url ? resolved.value.get(`${pack.id}@${pack.version}:${url}`) : undefined;
}
