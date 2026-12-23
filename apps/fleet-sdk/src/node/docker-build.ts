import { missingCheckoutInputs, missingSourceDeployInputs } from "./source-checkout.js";

/** Inputs needed by the sandbox Dockerfile, not by a core-only installation. */
const inputs = [
  [".dockerignore", "file"],
  ["apps/fleet-backend/Dockerfile.tuxee", "file"],
  ["apps/fleet-backend/docker/fleet-init.sh", "file"],
  ["apps/fleet-backend/docker/core-supervisor.sh", "file"],
  ["apps/fleet-backend/docker/fleet", "file"],
  ["apps/fleet-backend/docker/fleet-network.yaml", "file"],
  ["vendor/tuxee/go.mod", "file"],
  ["vendor/tuxee/go.sum", "file"],
  ["vendor/tuxee/package.json", "file"],
  ["vendor/tuxee/package-lock.json", "file"],
  ["vendor/tuxee/web", "directory"],
  ["vendor/tuxee/internal", "directory"],
  ["vendor/tuxee/internal/keeper/native", "directory"],
  ["vendor/tuxee/cmd/tuxee", "directory"],
  ["vendor/tuxee/third_party", "directory"],
  ["vendor/tuxee/THIRD_PARTY_NOTICES.md", "file"],
  ["vendor/tuxee/docker/build-gui.sh", "file"],
  ["vendor/tuxee/docker/build-audio.sh", "file"],
  ["vendor/tuxee/docker/entrypoint.sh", "file"],
] as const;

export function missingDockerBuildInputs(root: string): string[] {
  return [...missingSourceDeployInputs(root), ...missingCheckoutInputs(root, inputs)];
}

export function requireDockerBuildInputs(root: string): void {
  const missing = missingDockerBuildInputs(root);
  if (missing.length) throw Error(`Docker sandbox build files are missing: ${missing.join(", ")}. Use a complete Fleet checkout; for the Web hub set FLEET_CHECKOUT_ROOT to its root.`);
}
