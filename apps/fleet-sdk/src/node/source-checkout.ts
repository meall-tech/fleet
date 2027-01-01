import { accessSync, constants, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import type { ServiceKind } from "./config.js";

type Input = readonly [path: string, kind: "file" | "directory"];

/** Source deployments still copy a checkout; embedded binary assets are not deployment sources. */
const sourceInputs: readonly Input[] = [
  ["apps/fleet-backend/package.json", "file"],
  ["apps/fleet-backend/package-lock.json", "file"],
  ["apps/fleet-backend/src", "directory"],
  ["apps/fleet-backend/src/main.ts", "file"],
  ["apps/fleet-sdk/package.json", "file"],
  ["apps/fleet-sdk/package-lock.json", "file"],
  ["apps/fleet-sdk/src", "directory"],
];

export function missingCheckoutInputs(root: string, inputs: readonly Input[]): string[] {
  return inputs.filter(([path, kind]) => {
    try {
      const target = join(root, path);
      const stat = statSync(target);
      if (kind === "file" ? !stat.isFile() : !stat.isDirectory()) return true;
      accessSync(target, constants.R_OK | (kind === "directory" ? constants.X_OK : 0));
      return false;
    } catch (error) {
      if (["ENOENT", "ENOTDIR", "EACCES"].includes((error as NodeJS.ErrnoException).code ?? "")) return true;
      throw error;
    }
  }).map(([path]) => path);
}

export function missingSourceDeployInputs(root: string, service?: ServiceKind): string[] {
  const inputs = service
    ? [...sourceInputs, [
        `apps/fleet-backend/deploy/${service === "launchd" ? "fleet-backend.plist" : "fleet-backend-user.service"}`,
        "file",
      ] as const]
    : sourceInputs;
  return missingCheckoutInputs(root, inputs);
}

export function requireSourceDeployInputs(root: string, service?: ServiceKind): void {
  const missing = missingSourceDeployInputs(root, service);
  if (missing.length) throw Error(`Fleet source deployment files are missing: ${missing.join(", ")}. Use a complete Fleet checkout; for the Web hub set FLEET_CHECKOUT_ROOT to its root.`);
}

const checkoutMarkers: readonly Input[] = [
  ["apps/fleet-backend/package.json", "file"],
  ["apps/fleet-sdk/package.json", "file"],
];

/** Only inspect ancestors of the launch/config directories, never unrelated descendants. */
export function resolveCheckoutRoot(start: string, configFile?: string, override?: string): string | undefined {
  if (override !== undefined) {
    if (!override.trim() || override.includes("\0")) throw Error("FLEET_CHECKOUT_ROOT must name a Fleet checkout root.");
    const root = resolve(start, override);
    if (missingCheckoutInputs(root, checkoutMarkers).length) throw Error("FLEET_CHECKOUT_ROOT must point to a Fleet checkout root containing apps/fleet-backend and apps/fleet-sdk.");
    return root;
  }
  const visited = new Set<string>();
  for (const base of [start, ...(configFile ? [dirname(resolve(configFile))] : [])]) {
    let root = resolve(base);
    while (!visited.has(root)) {
      visited.add(root);
      if (!missingCheckoutInputs(root, checkoutMarkers).length) return root;
      const parent = dirname(root);
      if (parent === root) break;
      root = parent;
    }
  }
  return undefined;
}

/** Keep network-relative secrets/paths separate from deployment source inputs. */
export function deploymentRoot(config: { root: string; file?: string; sourceRoot?: string }): string {
  return config.sourceRoot ?? resolveCheckoutRoot(config.root, config.file, process.env.FLEET_CHECKOUT_ROOT)
    ?? process.env.FLEET_DEPLOYMENT_SOURCE_ROOT ?? config.root;
}
