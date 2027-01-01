// Declarations for scripts/fleet-release-version.mjs (plain JS build helper).
export function checkedInVersion(backendDir: string): string;
export function latestReleaseVersion(
  repository?: string,
  fetchImpl?: (repository: string) => Promise<{ ok: boolean; json: () => Promise<{ tag_name?: unknown }> }>,
): Promise<string | null>;
export function syncReleaseVersion(
  backendDir: string,
  options?: {
    repository?: string;
    refName?: string;
    fetchImpl?: (repository: string) => Promise<{ ok: boolean; json: () => Promise<{ tag_name?: unknown }> }>;
  },
): Promise<string>;
