// #179: uniform release-asset naming for the compiled fleet binary. Every
// compile target maps to exactly one release asset name `fleet-<os>-<arch>`
// (fleet-linux-x64, fleet-linux-arm64, fleet-darwin-x64, fleet-darwin-arm64).
// No bare `fleet` output, so a combined SHA256SUMS has no filename collisions.
// Used by build-fleet-bun.mjs; kept importable without side effects so tests
// can exercise the naming logic directly.
const knownTargets = ["bun-linux-x64", "bun-linux-arm64", "bun-darwin-x64", "bun-darwin-arm64"];

export function artifactName(target) {
  if (!knownTargets.includes(target)) {
    throw new Error(`unknown compile target: ${target}`);
  }
  return `fleet-${target.replace(/^bun-/, "")}`;
}
