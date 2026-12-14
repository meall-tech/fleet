import { execFileSync } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { buildPack } from "./build-pack.js";
import { loadBundle } from "../src/pack-bundle.js";

const scriptDir = fileURLToPath(new URL(".", import.meta.url));
const backendDir = resolve(scriptDir, "..");
const repoRoot = resolve(backendDir, "../..");

/** Per-pack build recipes beyond the generic `fleet pack build` pipeline. */
const recipes: Record<string, (out: string) => void> = {
  "fleet-browser": (out) => execFileSync("npm", ["run", "pack:browser", "--silent", "--", "--out", out], { cwd: backendDir, stdio: "inherit" }),
  "fleet-proactive-ops": (out) => execFileSync("npm", ["run", "pack:proactive", "--silent", "--", "--out", out], { cwd: backendDir, stdio: "inherit" }),
};

const { manifest } = await loadBundle(repoRoot);
for (const pack of manifest.packs) {
  if (pack.builtIn) { console.log(`Bundle ${pack.id}: compiled Fleet core built-in (no archive)`); continue; }
  const out = resolve(repoRoot, pack.archive!);
  if (recipes[pack.id]) recipes[pack.id](out);
  else await buildPack(resolve(repoRoot, pack.source!), out);
  if (!existsSync(out) || !statSync(out).isFile()) throw new Error(`Bundle pack archive was not produced: ${out}`);
  const sha256 = createHash("sha256").update(await readFile(out)).digest("hex");
  console.log(`Bundle ${pack.id}: ${pack.archive} · SHA-256 ${sha256}`);
}
console.log("Core pack bundle built.");
