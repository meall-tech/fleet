// #175: fleet's binary reports its own release-train version — the latest
// GitHub release of the repo (e.g. v1.1.0 → "1.1.0"), NOT the pi-* dependency
// family version. At build time the build scripts call syncReleaseVersion():
// it queries the GitHub releases API and updates apps/fleet-backend/package.json
// so the version embedded in the compiled binary (src/cli.ts imports the
// manifest) matches the release the binary is distributed from. Tagged builds
// use their exact tag; other builds never downgrade the checked-in version.
// When offline, the checked-in value is kept as the fallback.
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
 * Tagged builds use the exact release tag without a mutable network lookup.
 * Other builds may advance to the latest published release, but never downgrade
 * a checked-in release preparation. Network failure keeps the checked-in value.
 */
export async function syncReleaseVersion(backendDir, {
  repository, fetchImpl,
  refName = process.env.GITHUB_REF_TYPE === "tag" ? process.env.GITHUB_REF_NAME : "",
} = {}) {
  const current = checkedInVersion(backendDir);
  const taggedVersion = /^v?\d+\.\d+\.\d+$/.test(refName ?? "") ? refName.replace(/^v/, "") : null;
  const releaseVersion = taggedVersion ?? await latestReleaseVersion(repository, fetchImpl);
  if (!releaseVersion) return current;
  const newer = (left, right) => {
    const a = left.split(".").map(Number), b = right.split(".").map(Number);
    for (let i = 0; i < 3; i++) {
      if (a[i] !== b[i]) return a[i] > b[i];
    }
    return false;
  };
  const version = taggedVersion || newer(releaseVersion, current) ? releaseVersion : current;
  const pkgPath = join(backendDir, "package.json");
  const pkg = JSON.parse(readFileSync(pkgPath, "utf8"));
  if (pkg.version !== version) {
    pkg.version = version;
    writeFileSync(pkgPath, `${JSON.stringify(pkg, null, 2)}\n`);
  }
  return version;
}
