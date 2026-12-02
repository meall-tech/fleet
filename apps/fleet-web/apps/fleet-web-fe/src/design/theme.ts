/**
 * Fleet theme engine (NeonKit tokens-first adoption).
 *
 * Persists the user's mode (light / dark / system, defaulting to
 * prefers-color-scheme) and color theme in localStorage and mirrors them onto
 * <html data-theme-mode> / <html data-theme>, which src/design/tokens.css keys
 * on. No component logic depends on this beyond the header picker.
 */
export type ThemeMode = "system" | "light" | "dark";
export const COLOR_THEMES = ["green", "amber", "violet", "blue", "cyan", "teal", "rose", "pink", "orange", "indigo", "slate", "red"] as const;
export type ColorTheme = (typeof COLOR_THEMES)[number];

const MODE_KEY = "fleet:theme-mode";
const COLOR_KEY = "fleet:theme-color";
const DEFAULT_MODE: ThemeMode = "system";
const DEFAULT_COLOR: ColorTheme = "green";

export type ThemeListener = (state: { mode: ThemeMode; color: ColorTheme }) => void;
const listeners = new Set<ThemeListener>();

/** Subscribe to every applied theme change; returns an unsubscribe function. */
export function onThemeChange(listener: ThemeListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

const systemDark = () =>
  typeof matchMedia === "function" && matchMedia("(prefers-color-scheme: dark)").matches;

let mode: ThemeMode = DEFAULT_MODE;
let color: ColorTheme = DEFAULT_COLOR;
let media: MediaQueryList | undefined;

export function getThemeMode(): ThemeMode {
  return mode;
}
export function getColorTheme(): ColorTheme {
  return color;
}

function apply() {
  const root = document.documentElement;
  root.dataset.themeMode = mode === "system" ? (systemDark() ? "dark" : "light") : mode;
  root.dataset.theme = color;
  root.style.colorScheme = root.dataset.themeMode;
  for (const listener of listeners) {
    try {
      listener({ mode, color });
    } catch {
      /* a broken listener must not break the theme engine */
    }
  }
}

export function setThemeMode(next: ThemeMode) {
  mode = next;
  try {
    localStorage.setItem(MODE_KEY, next);
  } catch {
    /* private storage: theme stays session-local */
  }
  if (next === "system" && media) apply();
  else apply();
}

export function setColorTheme(next: ColorTheme) {
  color = next;
  try {
    localStorage.setItem(COLOR_KEY, next);
  } catch {
    /* private storage: theme stays session-local */
  }
  apply();
}

/** Initialises the engine and returns the persisted (or default) choices. */
export function initTheme(): { mode: ThemeMode; color: ColorTheme } {
  try {
    const storedMode = localStorage.getItem(MODE_KEY) as ThemeMode | null;
    if (storedMode === "system" || storedMode === "light" || storedMode === "dark") mode = storedMode;
    const storedColor = localStorage.getItem(COLOR_KEY) as ColorTheme | null;
    if (storedColor && COLOR_THEMES.includes(storedColor))
      color = storedColor;
  } catch {
    /* private storage: fall back to defaults */
  }
  if (typeof matchMedia === "function") {
    media = matchMedia("(prefers-color-scheme: dark)");
    media.addEventListener("change", apply);
  }
  apply();
  return { mode, color };
}
