/**
 * App identity constants for the #93 About section.
 *
 * `__APP_VERSION__` and `__APP_BUILD__` are injected by Vite (see
 * vite.config.ts: the Fleet release version from apps/fleet-backend/package.json
 * — the single release-driven source — plus the short git SHA of the build).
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

// #193: the About/Settings modal shows the *deployed* Fleet version, fetched at
// runtime from the hub's /healthz — never a stale build-time constant. These
// helpers keep that fetch testable without a browser.
/** Extracts the Fleet version from a /healthz payload; undefined when absent/malformed. */
export function runtimeVersionFromHealthz(payload: unknown): string | undefined {
  const version = (payload as { version?: unknown } | null)?.version;
  return typeof version === "string" && version.trim() ? version : undefined;
}

/**
 * Fetches the deployed Fleet version from /healthz. Every failure — offline,
 * non-JSON body, missing field — yields undefined so callers keep their
 * graceful fallback instead of showing nothing.
 */
export async function fetchRuntimeVersion(
  fetchImpl: (input: string, init?: RequestInit) => Promise<Response> = fetch,
  url = "/healthz",
): Promise<string | undefined> {
  try {
    const response = await fetchImpl(url, { headers: { accept: "application/json" } });
    if (!response.ok) return undefined;
    return runtimeVersionFromHealthz(await response.json());
  } catch {
    return undefined;
  }
}
