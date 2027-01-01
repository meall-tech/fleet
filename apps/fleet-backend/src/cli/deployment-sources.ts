import { mkdtemp, rm } from "node:fs/promises";
import { rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { embeddedBundle, embeddedFiles, extractEmbeddedBundle } from "./embedded-bundle.js";

/** A private per-process snapshot, never a writable cache shared with other users. */
export async function prepareDeploymentSources(): Promise<void> {
  const bundle = embeddedBundle(embeddedFiles(), "fleet-sources/");
  if (!bundle) return;
  const directory = await mkdtemp(join(tmpdir(), "fleet-deployment-sources-"));
  try { await extractEmbeddedBundle(bundle, directory); }
  catch (error) { await rm(directory, { recursive: true, force: true }); throw error; }
  process.env.FLEET_DEPLOYMENT_SOURCE_ROOT = directory;
  process.once("exit", () => rmSync(directory, { recursive: true, force: true }));
}
