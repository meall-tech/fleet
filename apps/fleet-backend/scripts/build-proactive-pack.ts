import { build } from "esbuild";
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, rmSync, copyFileSync, existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const scriptDir = dirname(fileURLToPath(import.meta.url));
const root = resolve(scriptDir, "../../..");
const source = join(root, "packs/proactive-ops");
const staging = join(root, "dist/fleet-proactive-ops");
const archive = join(root, "dist/fleet-proactive-ops.zip");
const backendEntry = join(staging, "backend/index.mjs");

rmSync(staging, { recursive: true, force: true });
mkdirSync(join(staging, "backend"), { recursive: true });
mkdirSync(join(staging, "ui"), { recursive: true });
mkdirSync(join(staging, "assets"), { recursive: true });
copyFileSync(join(source, "fleet-pack.json"), join(staging, "fleet-pack.json"));
copyFileSync(join(source, "ui/index.js"), join(staging, "ui/index.js"));
cpSync(join(source, "assets/mock-repo-template"), join(staging, "assets/mock-repo-template"), { recursive: true });
await build({
  entryPoints: [join(source, "backend/index.ts")],
  bundle: true,
  packages: "bundle",
  platform: "node",
  format: "esm",
  target: "node22",
  external: ["node:*"],
  banner: { js: 'import { createRequire as __fleetCreateRequire } from "node:module"; const require = __fleetCreateRequire(import.meta.url);' },
  outfile: backendEntry,
  sourcemap: false,
  legalComments: "none",
});
if (!existsSync(join(staging, "assets/mock-repo-template/commits.json"))) throw new Error("Pack mock repository template is incomplete");
mkdirSync(dirname(archive), { recursive: true });
rmSync(archive, { force: true });
execFileSync("zip", ["-q", "-r", archive, "fleet-pack.json", "backend", "ui", "assets"], { cwd: staging });
console.log(`Built ${archive}`);
