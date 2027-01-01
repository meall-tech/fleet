import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inspectPack, MAX_PACK_ARCHIVE } from "../src/pack-validation.js";
import fleetPackage from "../package.json" with { type: "json" };
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";
import { validatePackRuntime } from "../src/pack-workflow.js";

export async function validatePackCommand(args: string[]) {
let path: string | undefined, runtime = false, json = false;
try {
  for (const arg of args) {
    if (arg === "--runtime") runtime = true;
    else if (arg === "--json") json = true;
    else if (!arg.startsWith("-") && !path) path = arg;
    else throw Error("Usage: validate-pack.ts ZIP [--runtime] [--json]");
  }
  if (!path) throw Error("Usage: validate-pack.ts ZIP [--runtime] [--json]");
  const info = await stat(path);
  if (!info.isFile() || info.size > MAX_PACK_ARCHIVE) throw Error("ZIP must be a regular file of at most 64 MiB");
  const bytes = await readFile(path), pkg = fleetPackage;
  const report = inspectPack(bytes, { sdk: 1, fleetApi: 1, piDurable: pkg.dependencies["@earendil-works/pi-durable"] });
  if (runtime && report.static.status === "passed") {
    const directory = await mkdtemp(join(tmpdir(), "fleet-pack-validation-"));
    try {
      const staged = join(directory, "candidate.zip");
      await writeFile(staged, bytes, { mode: 0o444, flag: "wx" });
      report.runtime = await validatePackRuntime(staged);
    } finally { await rm(directory, { recursive: true, force: true }); }
  }
  console.log(json ? JSON.stringify(report) : `SHA256 ${report.sha256}\nStatic: ${report.static.status}${report.static.errors.length ? `\n${report.static.errors.join("\n")}` : ""}\nRuntime: ${report.runtime.status}${report.runtime.reason ? ` — ${report.runtime.reason}` : ""}${report.runtime.checks?.length ? `\nChecks: ${report.runtime.checks.join(", ")}` : ""}`);
  if (report.static.status === "failed" || report.runtime.status === "failed") process.exitCode = 1;
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  if (json) console.log(JSON.stringify({ error: message })); else console.error(message);
  process.exitCode = 1;
}

}
if (process.argv[1] && /[\\/]scripts[\\/]validate-pack\.[cm]?[jt]s$/.test(process.argv[1]) && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) await validatePackCommand(process.argv.slice(2));
