// Embedded core pack bundle access for the compiled binary (#175): the build
// embeds `dist/fleet-bundle/` (packs/bundle.json + archive files) with
// `bun build --compile --asset`; `Bun.embeddedFiles` then lists each file under
// a name whose path ends in "fleet-bundle/<relative path>" (the asset
// directory's basename is preserved). Install time extracts those bytes into
// FLEET_HOME so the core's FLEET_PACK_BUNDLE_DIR provisioning can install the
// bundle packs inactive at boot.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

/** Bun.embeddedFiles, typed loosely so tests can inject their own lists. */
export function embeddedFiles(): readonly EmbeddedBlob[] | undefined {
  return (globalThis as { Bun?: { embeddedFiles?: readonly EmbeddedBlob[] } }).Bun?.embeddedFiles;
}

export interface EmbeddedBlob {
  name: string;
  arrayBuffer(): Promise<ArrayBuffer>;
}

export interface EmbeddedBundle {
  /** Relative path inside the bundle (e.g. "packs/bundle.json", "dist/fleet-kanban.zip"). */
  files: Record<string, EmbeddedBlob>;
}

/**
 * Collect embedded bundle files. `marker` is the staging directory's basename;
 * anything not under it is ignored. Returns undefined when the binary carries
 * no bundle (checkout mode, or a backend-only PoC binary).
 */
export function embeddedBundle(
  files: readonly EmbeddedBlob[] | undefined,
  marker = "fleet-bundle/",
): EmbeddedBundle | undefined {
  if (!files?.length) return undefined;
  const collected: Record<string, EmbeddedBlob> = {};
  for (const blob of files) {
    const i = blob.name.lastIndexOf(marker);
    if (i < 0) continue;
    const rel = blob.name.slice(i + marker.length);
    if (rel && !rel.endsWith("/")) collected[rel] = blob;
  }
  return Object.keys(collected).length ? { files: collected } : undefined;
}

/** Write every embedded bundle file under `destDir`, preserving relative paths. */
export async function extractEmbeddedBundle(
  bundle: EmbeddedBundle,
  destDir: string,
  writeFile: (path: string, data: Buffer, mode: number) => Promise<void> | void = defaultWrite,
): Promise<void> {
  for (const [rel, blob] of Object.entries(bundle.files)) {
    if (rel.includes("..") || rel.startsWith("/")) throw new Error(`Embedded bundle path escapes the bundle dir: ${rel}`);
    await writeFile(join(destDir, rel), Buffer.from(await blob.arrayBuffer()), 0o644);
  }
}

function defaultWrite(path: string, data: Buffer, mode: number): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, data, { mode });
}
