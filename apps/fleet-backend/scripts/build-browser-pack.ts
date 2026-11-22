import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = fileURLToPath(new URL(".", import.meta.url));
execFileSync(process.execPath, [
  "--import", "tsx", resolve(here, "build-pack.ts"),
  resolve(here, "../../../packs/browser"),
  "--out", resolve(here, "../../../dist/fleet-browser.zip"),
  ...process.argv.slice(2),
], { stdio: "inherit", cwd: resolve(here, "..") });
