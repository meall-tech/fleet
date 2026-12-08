/**
 * Per-theme app icon resolution (#70 item 1).
 *
 * One colored variant of the #67 swarm mark per color theme. Components read
 * `appIconUrl` reactively (brandmark, welcome symbol, agent orb); the runtime
 * favicon/theme-color swap is handled by `applyAppIcon` and re-applied by the
 * theme engine on every change. `/icons/fleet-network.svg` stays the static
 * green default for the no-JS / first-paint favicon link in index.html.
 */
import { computed, ref } from "vue";
import type { ColorTheme, ThemeMode } from "./theme";
import { getColorTheme, getThemeMode, onThemeChange } from "./theme";

export const APP_ICON_FILES: Record<ColorTheme, string> = {
  blue: "/icons/fleet-network-blue.svg",
  cyan: "/icons/fleet-network-cyan.svg",
  teal: "/icons/fleet-network-teal.svg",
  rose: "/icons/fleet-network-rose.svg",
  pink: "/icons/fleet-network-pink.svg",
  orange: "/icons/fleet-network-orange.svg",
  indigo: "/icons/fleet-network-indigo.svg",
  slate: "/icons/fleet-network-slate.svg",
  red: "/icons/fleet-network-red.svg",

  green: "/icons/fleet-network-green.svg",
  amber: "/icons/fleet-network-amber.svg",
  violet: "/icons/fleet-network-violet.svg",
};

const RESOLVED_MODE = "light" as const;

/** Browser-chrome colors per theme, applied to <meta name="theme-color">. */
export const THEME_COLORS: Record<ColorTheme, Record<ThemeMode, string>> = {
  blue: { system: "#f4f7f5", light: "#f4f7f5", dark: "#101613" },
  cyan: { system: "#f4f7f5", light: "#f4f7f5", dark: "#101613" },
  teal: { system: "#f4f7f5", light: "#f4f7f5", dark: "#101613" },
  rose: { system: "#f4f7f5", light: "#f4f7f5", dark: "#101613" },
  pink: { system: "#f4f7f5", light: "#f4f7f5", dark: "#101613" },
  orange: { system: "#f4f7f5", light: "#f4f7f5", dark: "#101613" },
  indigo: { system: "#f4f7f5", light: "#f4f7f5", dark: "#101613" },
  slate: { system: "#f4f7f5", light: "#f4f7f5", dark: "#101613" },
  red: { system: "#f4f7f5", light: "#f4f7f5", dark: "#101613" },

  green: { system: "#f4f7f5", light: "#f4f7f5", dark: "#101613" },
  amber: { system: "#fdf6ec", light: "#fdf6ec", dark: "#171208" },
  violet: { system: "#f7f5fd", light: "#f7f5fd", dark: "#131021" },
};

/** "system" resolves like the theme engine does: via prefers-color-scheme. */
export function resolveThemeMode(mode: ThemeMode, systemPrefersDark: boolean): "light" | "dark" {
  if (mode === "system") return systemPrefersDark ? "dark" : RESOLVED_MODE;
  return mode;
}

export function appIconPathFor(color: ColorTheme): string {
  return APP_ICON_FILES[color] ?? APP_ICON_FILES.green;
}

export function themeColorFor(color: ColorTheme, mode: ThemeMode, systemPrefersDark = false): string {
  const resolved = resolveThemeMode(mode, systemPrefersDark);
  return THEME_COLORS[color]?.[resolved] ?? THEME_COLORS.green[resolved];
}

/** Re-applies the favicon link and the theme-color metas for the active theme. */
export function applyAppIcon(doc: Document = document): void {
  const color = getColorTheme();
  const mode = getThemeMode();
  const link = doc.querySelector<HTMLLinkElement>('link[rel="icon"]');
  if (link) link.href = appIconPathFor(color);
  const metas = doc.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]');
  if (!metas.length) return;
  const pair = THEME_COLORS[color] ?? THEME_COLORS.green;
  if (metas.length === 1 && !metas[0].media) {
    // Legacy single meta: resolved color for the current mode.
    const dark =
      mode === "dark" ||
      (mode === "system" && typeof matchMedia === "function" &&
        matchMedia("(prefers-color-scheme: dark)").matches);
    metas[0].content = themeColorFor(color, mode, dark);
    return;
  }
  // Media-scoped pair. Android picks the system-matching meta for the status
  // bar and (newer Chrome) the navigation bar; a single JS-updated meta only
  // reaches the status bar, so both stay in sync here and in the boot script.
  if (mode === "system") {
    // The browser resolves prefers-color-scheme natively.
    metas.forEach((meta) => {
      meta.content = /dark/.test(meta.media) ? pair.dark : pair.light;
    });
    return;
  }
  // Forced light/dark pins both metas so Android UI follows the app.
  const forced = mode === "dark" ? pair.dark : pair.light;
  metas.forEach((meta) => {
    meta.content = forced;
  });
}

/** Installs the runtime swap; returns its unsubscribe. */
export function initAppIcon(): () => void {
  applyAppIcon();
  return onThemeChange(() => applyAppIcon());
}

/* Reactive surface for components ---------------------------------------- */

const colorRef = ref<ColorTheme>(getColorTheme());
const modeRef = ref<ThemeMode>(getThemeMode());
let subscribed = false;

export function ensureIconReactivity(): void {
  // Always re-sync the current engine state: module evaluation can run before
  // initTheme() reads localStorage, so the refs may hold the default green
  // while a non-green theme is persisted (the reload bug).
  colorRef.value = getColorTheme();
  modeRef.value = getThemeMode();
  if (subscribed) return;
  subscribed = true;
  onThemeChange(() => {
    colorRef.value = getColorTheme();
    modeRef.value = getThemeMode();
  });
}

/** Reactive asset URL for the active color theme (brandmark / orb / welcome). */
export const appIconUrl = computed(() => appIconPathFor(colorRef.value));

/** Reactive browser-chrome color (exposed for tests / future header uses). */
export const appThemeColor = computed(() => themeColorFor(colorRef.value, modeRef.value));
