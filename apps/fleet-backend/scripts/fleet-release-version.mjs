// #175: fleet's binary reports its own release-train version — the latest
// GitHub release of the repo (e.g. v1.1.0 → "1.1.0"), NOT the pi-* dependency
// family version. At build time the build scripts call syncReleaseVersion():
// it queries the GitHub releases API and updates apps/fleet-backend/package.json
// so the version embedded in the compiled binary (src/cli.ts imports the
// manifest) matches the release the binary is distributed from. When offline,
// the checked-in value is kept as the fallback.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export function checkedInVersion(backendDir) {
  const pkg = JSON.parse(readFileSync(join(backendDir, "package.json"), "utf8"));
  return pkg.version;
}

async function defaultFetch(repository) {
  return fetch(`https://api.github.com/repos/${repository}/releases/latest`, {
    headers: { "user-agent": "fleet-build", accept: "application/vnd.github+json" },
    signal: AbortSignal.timeout(10_000),
  });
}

/**
 * Version string from the repo's latest release ("v1.2.3" → "1.2.3"), or null
 * when the release is unreachable, the response is bad, or the tag is not a
 * plain semver tag. `fetchImpl` (test injectable) receives the repository name
 * and resolves a {ok, json()}-shaped response; every failure path yields null.
 */
export async function latestReleaseVersion(repository = "meall-tech/fleet", fetchImpl = defaultFetch) {
  try {
    const response = await fetchImpl(repository);
    if (!response?.ok) return null;
    const release = await response.json();
    const tag = typeof release?.tag_name === "string" ? release.tag_name : "";
    const version = tag.replace(/^v/, "");
    return /^\d+\.\d+\.\d+$/.test(version) ? version : null;
  } catch {
    return null;
  }
}

/**
 * Sync package.json's version to the repo's latest release. Returns the
 * version the build embeds (release version when reachable, else the
 * checked-in value). Best-effort: a network failure never fails the build.
 */
export async function syncReleaseVersion(backendDir, { repository, fetchImpl } = {}) {
  const releaseVersion = await latestReleaseVersion(repository, fetchImpl);
  if (!releaseVersion) return checkedInVersion(backendDir);
  const pkgPath = join(backendDir, "package.json");
  const pkg = JSON.parse(readFileSync(pkgPath, "utf8"));
  if (pkg.version !== releaseVersion) {
    pkg.version = releaseVersion;
    writeFileSync(pkgPath, `${JSON.stringify(pkg, null, 2)}\n`);
  }
  return releaseVersion;
}
