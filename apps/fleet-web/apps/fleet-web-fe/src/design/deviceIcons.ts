/**
 * Machine icon descriptor rendering (issue 127).
 *
 * Maps descriptor names from the shared catalog (`@sdk/icons`) to lucide
 * components available in the Web UI. `exe` and `apple` stay special SVG marks
 * rendered by DeviceIcon.vue itself; unknown descriptors resolve to null so
 * DeviceIcon falls back to the kind/platform heuristic.
 */
import {
  Bot,
  Box,
  Container,
  Cpu,
  Database,
  Globe,
  HardDrive,
  Laptop,
  Monitor,
  Network,
  Router,
  Server,
  Smartphone,
  Tablet,
  Terminal,
  Cloud,
} from "@lucide/vue";
import type { Component } from "vue";
import { DEVICE_ICONS } from "@sdk/icons";

/** Descriptor name → lucide component, for every non-mark descriptor. */
export const DEVICE_ICON_COMPONENTS: Record<string, Component> = {
  laptop: Laptop,
  server: Server,
  container: Container,
  monitor: Monitor,
  smartphone: Smartphone,
  tablet: Tablet,
  database: Database,
  router: Router,
  "hard-drive": HardDrive,
  cpu: Cpu,
  globe: Globe,
  box: Box,
  terminal: Terminal,
  cloud: Cloud,
  network: Network,
  bot: Bot,
};

/** Special marks DeviceIcon renders with inline SVG paths, not lucide. */
export const DEVICE_MARK_ICONS = ["exe", "apple"] as const;

/** Component for a descriptor; null (unknown/absent) means heuristic fallback. */
export function deviceIconComponent(name: string | null | undefined): Component | null {
  if (!name) return null;
  return DEVICE_ICON_COMPONENTS[name] ?? null;
}

/** Chooser options in catalog order, excluding inline-SVG marks. */
export const CHOOSER_ICONS = DEVICE_ICONS.filter(
  (icon) => icon.name !== "exe" && icon.name !== "apple",
);
