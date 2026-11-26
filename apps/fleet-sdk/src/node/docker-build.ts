import { existsSync } from "node:fs";
import { join } from "node:path";

/** Inputs needed by the sandbox Dockerfile, not by a core-only installation. */
const inputs = [
  ".dockerignore",
  "apps/fleet-backend/Dockerfile.tuxee",
  "apps/fleet-backend/docker/fleet-init.sh",
  "apps/fleet-sdk/package.json",
  "apps/proactive-dpi-demo/mock-repo-template",
  "vendor/tuxee/go.mod",
  "vendor/tuxee/package.json",
  "vendor/tuxee/docker/build-gui.sh",
  "vendor/tuxee/docker/build-audio.sh",
  "vendor/tuxee/docker/entrypoint.sh",
];

export function missingDockerBuildInputs(root: string): string[] {
  return inputs.filter(path => !existsSync(join(root, path)));
}

export function requireDockerBuildInputs(root: string): void {
  const missing = missingDockerBuildInputs(root);
  if (missing.length) throw Error(`Docker sandbox build files are missing: ${missing.join(", ")}. Update this installation from a complete Fleet checkout.`);
}
