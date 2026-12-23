import { readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { Store } from "./store.js";
import shippedManifest from "../../../packs/bundle.json" with { type: "json" };

/**
 * Core pack bundle (#154): the pack set shipped with every Fleet install,
 * installed inactive until an operator enables it in Extend.
 *
 * The bundle lives in `packs/bundle.json`; archive paths resolve against the
 * bundle directory (the repository root: `dist/<archive>.zip`).
 *
 * Installation is opt-in per boot through `FLEET_PACK_BUNDLE_DIR`, which the
 * standard provisioning path (`fleet install all`, device provisioning via
 * `writeEnv`) points at the checkout's `dist` directory. An unset variable keeps
 * development, tests and manual installs exactly as before; operators can also
 * install bundles explicitly with `fleet core pack bundle-install TARGET`.
 */

export const bundleEnv = "FLEET_PACK_BUNDLE_DIR";

export type BundlePack = {
  id: string;
  source?: string;
  archive?: string;
};

export type BundleManifest = { version: number; description?: string; packs: BundlePack[] };

/** Repository root (contains packs/ and dist/) relative to this source file. */
const repoRoot = resolve(fileURLToPath(new URL("../../..", import.meta.url)));

const idPattern = /^[a-z0-9][a-z0-9._-]{0,63}$/;

export function parseBundleManifest(value: unknown): BundleManifest {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error("Invalid pack bundle manifest");
  const manifest = value as BundleManifest;
  if (manifest.version !== 1 || !Array.isArray(manifest.packs) || !manifest.packs.length)
    throw new Error("Invalid pack bundle manifest; expected { version: 1, packs: [...] }");
  const ids = new Set<string>();
  for (const pack of manifest.packs) {
    if (typeof pack !== "object" || pack === null) throw new Error("Invalid pack bundle entry");
    if (typeof pack.id !== "string" || !idPattern.test(pack.id)) throw new Error(`Invalid pack bundle id: ${String(pack.id)}`);
    if (ids.has(pack.id)) throw new Error(`Duplicate pack bundle entry: ${pack.id}`);
    ids.add(pack.id);
    if (typeof pack.archive !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._-]*(\/[A-Za-z0-9][A-Za-z0-9._-]*)*\.zip$/.test(pack.archive))
      throw new Error(`Pack bundle entry ${pack.id} needs an archive file name`);
    if (pack.source !== undefined && (typeof pack.source !== "string" || pack.source.startsWith("/") || pack.source.includes("..")))
      throw new Error(`Invalid pack bundle source for ${pack.id}`);
  }
  return manifest;
}

/** Read `packs/bundle.json`; `dir` defaults to the bundle environment override, then the repository root. */
export async function loadBundle(dir?: string): Promise<{ dir: string; manifest: BundleManifest }> {
  const root = dir ?? process.env[bundleEnv] ?? repoRoot;
  const manifest = parseBundleManifest(JSON.parse(await readFile(join(root, "packs", "bundle.json"), "utf8")));
  return { dir: root, manifest };
}

/** The canonical shipped manifest is embedded by bundlers, independent of the checkout and install overrides. */
let shippedBundle: Promise<Set<string>> | undefined;
export function bundledPackIds(): Promise<Set<string>> {
  shippedBundle ??= Promise.resolve().then(() =>
    new Set(parseBundleManifest(shippedManifest).packs.map((pack) => pack.id)));
  return shippedBundle;
}

export type BundleInstallResult = { installed: string[]; present: string[]; skipped: string[]; upgraded: string[] };

/**
 * Install every bundle archive that is not yet installed, always inactive.
 * Existing installs are never replaced unless an explicit `upgrade` hook is supplied
 * (operator-initiated bundle refresh): provisioning must not silently overwrite
 * operator-reviewed bytes (#166).
 */
export async function installBundlePacks(
  dir: string,
  manifest: BundleManifest,
  install: (archive: Buffer) => Promise<unknown>,
  isInstalled: (id: string) => boolean,
  onMissing: "skip" | "throw" = "throw",
  upgrade?: (archive: Buffer) => Promise<unknown>,
  installedSha256?: (id: string) => string | null | undefined,
): Promise<BundleInstallResult> {
  const result: BundleInstallResult = { installed: [], present: [], skipped: [], upgraded: [] };
  for (const pack of manifest.packs) {
    const archive = join(dir, pack.archive!);
    if (!existsSync(archive)) {
      const message = `Bundle pack archive is missing: ${archive}. Run: npm --prefix apps/fleet-backend run pack:bundle`;
      if (onMissing === "throw") throw new Error(message);
      console.warn(`Core pack bundle: skipped ${pack.id}. ${message}`);
      result.skipped.push(pack.id);
      continue;
    }
    if (isInstalled(pack.id)) {
      // Explicit refresh replaces differing bytes through the drain-and-rollback upgrade path.
      if (upgrade && installedSha256) {
        const { createHash } = await import("node:crypto");
        const sha256 = createHash("sha256").update(await readFile(archive)).digest("hex");
        if (installedSha256(pack.id) !== sha256) {
          await upgrade(await readFile(archive));
          result.upgraded.push(pack.id);
          continue;
        }
      }
      result.present.push(pack.id);
      continue;
    }
    await install(await readFile(archive));
    result.installed.push(pack.id);
  }
  return result;
}

/** Boot-time bundle installation for a store; used by Store.open when the bundle directory is configured.
 *  `refresh` (operator-explicit) also replaces differing installed bytes through the upgrade path (#166). */
export async function installStoreBundle(store: Store, refresh = false): Promise<BundleInstallResult | undefined> {
  if (!store.options.packBundleDir) return undefined;
  const { dir, manifest } = await loadBundle(store.options.packBundleDir);
  // A provisioning machine may not have built every archive; missing archives are
  // skipped with a warning, while invalid bytes still fail the boot precisely.
  const result = await installBundlePacks(dir, manifest, (archive) => store.packs.install(archive),
    (id) => store.packs.list().some((pack) => pack.id === id), "skip",
    refresh ? (archive) => store.packs.upgrade(archive) : undefined,
    refresh ? (id) => store.packs.list().find((pack) => pack.id === id)?.archiveSha256 : undefined);
  if (result.installed.length) console.log(`Installed core pack bundle (inactive): ${result.installed.join(", ")}`);
  if (result.upgraded.length) console.log(`Upgraded core pack bundle (explicit refresh): ${result.upgraded.join(", ")}`);
  return result;
}
