// #179: uniform release-asset naming for the compiled fleet binary. Every
// compile target maps to exactly one release asset name `fleet-<os>-<arch>`
// (fleet-linux-x64, fleet-linux-arm64, fleet-darwin-x64, fleet-darwin-arm64).
// No bare `fleet` output, so a combined SHA256SUMS has no filename collisions.
// Both the bare id (`linux-x64`, used by the release-assets.yml matrix and the
// build:full npm script) and the raw bun compile target (`bun-linux-x64`) are
// accepted, so callers never have to remember which spelling is which. Kept
// importable without side effects so tests can exercise the naming logic.
const knownTargets = ["linux-x64", "linux-arm64", "darwin-x64", "darwin-arm64"];

// Bun's `build --target` only understands the `bun-` prefixed spelling.
export function bunTarget(target) {
  return `bun-${osArch(target)}`;
}

export function artifactName(target) {
  return `fleet-${osArch(target)}`;
}

function osArch(target) {
  const bare = target.replace(/^bun-/, "");
  if (!knownTargets.includes(bare)) {
    throw new Error(`unknown compile target: ${target}`);
  }
  return bare;
}
