// Pack catalogs and UI modules are keyed by device/version in packRuntime.
// Never keep one "current device" module map: panels from many devices coexist.
import { devicePacks, loadDevicePacks, loadedPackUi, packUiAvailable } from "./packRuntime.js";

export interface RuntimePanel {
  pack: { id: string; version: string; runtime?: { uiEntry?: string }; components: { ui: Array<{ id: string; title: string; element?: string; transcriptOnly?: boolean }> } };
  component: { id: string; title: string; icon?: string; element?: string; transcriptOnly?: boolean };
  id: string;
}

export function syncPackPanels(deviceId: string | undefined, refresh?: () => void): void {
  // Listing panels needs metadata only. The host loads the selected module on demand.
  if (deviceId) void loadDevicePacks(deviceId).finally(() => refresh?.());
}

export function packPanels(deviceId: string | undefined, extensions: ReadonlySet<string>): RuntimePanel[] {
  if (!deviceId) return [];
  return devicePacks(deviceId)
    .filter(pack => packUiAvailable(pack, extensions))
    .flatMap(pack => pack.runtime?.uiEntry
      ? pack.components.ui.filter(component => !component.transcriptOnly).map(component => ({ pack, component, id: `pack:${pack.id}:${component.id}` }))
      : []);
}

export function packPanelTag(deviceId: string | undefined, packId: string, componentId: string): string | undefined {
  if (!deviceId) return;
  const pack = devicePacks(deviceId).find(pack => pack.id === packId);
  return pack ? loadedPackUi(deviceId, pack)?.panels?.[componentId] : undefined;
}
