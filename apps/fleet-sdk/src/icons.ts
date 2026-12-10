// Machine icon descriptor catalog (#127).
//
// A device's `icon` field stores one of these descriptor names (kebab-case
// lucide icon names, plus the two special marks `exe` and `apple` that the Web
// UI already hardcodes in DeviceIcon.vue). The catalog is shared by the SDK
// (config parsing, registry validation), the web hub (management endpoints)
// and the frontend (rendering and the IconChooser), so every client agrees on
// which descriptors are valid. An empty/absent/unknown descriptor means
// "render the kind/platform heuristic" — unknown values never break anything.

export interface DeviceIconDescriptor {
  /** Stable descriptor string stored in the registry/config/wire. */
  name: string;
  /** Human label shown in the chooser and used as the accessible name. */
  label: string;
  /** What kind of machine the descriptor suits. */
  description: string;
}

export const DEVICE_ICONS: readonly DeviceIconDescriptor[] = [
  { name: "laptop", label: "Laptop", description: "The machine you work on directly." },
  { name: "server", label: "Server", description: "A headless rack or VPS box." },
  { name: "apple", label: "Mac", description: "An Apple Mac or macOS machine." },
  { name: "exe", label: "exe.dev", description: "An exe.dev virtual machine." },
  { name: "container", label: "Container", description: "A Docker or other container sandbox." },
  { name: "monitor", label: "Desktop", description: "A workstation with a display." },
  { name: "smartphone", label: "Phone", description: "A mobile device." },
  { name: "tablet", label: "Tablet", description: "A tablet device." },
  { name: "database", label: "Database", description: "A machine that mostly runs data stores." },
  { name: "router", label: "Router", description: "A router, gateway or edge box." },
  { name: "hard-drive", label: "Storage", description: "A NAS or dedicated storage box." },
  { name: "cpu", label: "Compute", description: "A GPU or high-compute worker." },
  { name: "globe", label: "Internet", description: "A public internet-facing endpoint." },
  { name: "box", label: "Box", description: "A generic or miscellaneous machine." },
  { name: "terminal", label: "Terminal", description: "A CLI-first build or tooling box." },
  { name: "cloud", label: "Cloud", description: "A cloud-hosted instance." },
  { name: "network", label: "Cluster", description: "A group or cluster of machines." },
  { name: "bot", label: "Bot", description: "A self-running automation device." },
] as const;

const BY_NAME = new Map(DEVICE_ICONS.map((icon) => [icon.name, icon]));

/** Every valid descriptor name, in catalog order. */
export const DEVICE_ICON_NAMES: readonly string[] = DEVICE_ICONS.map((icon) => icon.name);

/** True when the value is a supported descriptor name. */
export function isDeviceIcon(value: unknown): value is string {
  return typeof value === "string" && BY_NAME.has(value);
}

/** Display label for a descriptor; unknown names fall back to the raw value. */
export function deviceIconLabel(name: string | null | undefined): string {
  if (!name) return "Automatic";
  return BY_NAME.get(name)?.label ?? name;
}

/**
 * Normalize an icon value from an untrusted source (request body, YAML field).
 * Returns null when unset/empty ("use the heuristic"), the trimmed descriptor
 * when valid, and throws on unknown non-empty values so bad data is rejected
 * at the boundary rather than rendered oddly.
 */
export function normalizeDeviceIcon(value: unknown, where = "icon"): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") throw Error(`${where} must be a string`);
  const name = value.trim();
  if (!name) return null;
  if (!isDeviceIcon(name))
    throw Error(`${where} must be one of: ${DEVICE_ICON_NAMES.join(", ")}`);
  return name;
}
