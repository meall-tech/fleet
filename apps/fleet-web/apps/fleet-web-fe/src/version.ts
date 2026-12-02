/**
 * App identity constants for the #93 About section.
 *
 * `__APP_VERSION__` and `__APP_BUILD__` are injected by Vite (see
 * vite.config.ts: package.json version plus the short git SHA of the build).
 * Everything is guarded so plain `tsx --test` runs — where the defines are
 * absent — fall back gracefully instead of throwing.
 */
declare const __APP_VERSION__: string | undefined;
declare const __APP_BUILD__: string | undefined;

export interface AppVersionInfo {
  version: string;
  build: string;
}

export function appVersionInfo(): AppVersionInfo {
  const info: AppVersionInfo = { version: "unknown", build: "dev" };
  try {
    if (typeof __APP_VERSION__ === "string" && __APP_VERSION__) info.version = __APP_VERSION__;
  } catch {
    /* define absent (e.g. unit tests): keep the fallback */
  }
  try {
    if (typeof __APP_BUILD__ === "string" && __APP_BUILD__) info.build = __APP_BUILD__;
  } catch {
    /* define absent: keep the fallback */
  }
  return info;
}
