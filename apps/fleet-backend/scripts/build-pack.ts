import { build } from "esbuild";
import fleetPackage from "../package.json" with { type: "json" };
import { lstat, mkdir, readFile, readdir, realpath, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createPackArchive, inspectPack, isPrivatePackPath, MAX_PACK_ARCHIVE, validatePackManifest } from "../src/pack-validation.js";

const backendDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/** Bundle runtime outputs and a bounded, credential-filtered editable source snapshot. */
export async function buildPack(directory: string, output?: string) {
  const source = await realpath(directory);
  const pkg = fleetPackage;
  const versions = { sdk: 1 as const, fleetApi: 1 as const, piDurable: pkg.dependencies["@earendil-works/pi-durable"] as string };
  const manifestPath = join(source, "fleet-pack.json");
  if (!(await lstat(manifestPath)).isFile()) throw Error("fleet-pack.json must be a regular file, not a link");
  const raw = await readFile(manifestPath), manifest = validatePackManifest(JSON.parse(raw.toString("utf8")), versions);
  const files = new Map<string, Buffer>([["fleet-pack.json", raw]]);
  let total = raw.length;
  let backendEntry: string | undefined;
  let backendInputs: string[] = [];
  const add = (name: string, bytes: Buffer) => {
    if (files.has(name)) return;
    total += bytes.length;
    if (total > MAX_PACK_ARCHIVE) throw Error("Pack build exceeds 64 MiB");
    files.set(name, bytes);
  };
  if (manifest.runtime?.backendEntry) {
    let entry: string | undefined;
    for (const extension of ["ts", "mts", "mjs", "js"]) {
      const candidate = join(source, `backend/index.${extension}`);
      try {
        const info = await lstat(candidate);
        if (!info.isFile()) throw Error(`Backend entry must be a regular file: ${candidate}`);
        entry = candidate; break;
      } catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
    }
    if (!entry) throw Error("No backend/index.ts, .mts, .mjs or .js entry exists");
    if (!(await lstat(join(source, "backend"))).isDirectory()) throw Error("Backend directory must not be a link");
    backendEntry = entry;
    const bun = (globalThis as unknown as { Bun?: { build(options: Record<string, unknown>): Promise<{
      success: boolean; logs: unknown[]; outputs: { arrayBuffer(): Promise<ArrayBuffer> }[];
      metafile: { inputs: Record<string, unknown> };
    }> } }).Bun;
    if (bun && process.env.FLEET_DEPLOYMENT_SOURCE_ROOT) {
      const result = await bun.build({
        entrypoints: [entry], root: source, bundle: true, target: "node", format: "esm",
        external: ["node:*"], write: false, metafile: true,
      });
      if (!result.success) throw Error(`Pack build failed: ${result.logs.join("; ")}`);
      if (result.outputs.length !== 1) throw Error("Pack backend must compile to a single module");
      add("backend/index.mjs", Buffer.from(await result.outputs[0].arrayBuffer()));
      backendInputs = Object.keys(result.metafile.inputs).map(input => resolve(input));
    } else {
    const result = await build({
      entryPoints: [entry], absWorkingDir: source, bundle: true, packages: "bundle", platform: "node", format: "esm", target: "node22",
      external: ["node:*"], nodePaths: [join(backendDir, "node_modules")], write: false, outfile: "index.mjs", sourcemap: false, legalComments: "none", metafile: true,
      banner: { js: 'import { createRequire as __fleetCreateRequire } from "node:module"; const require = __fleetCreateRequire(import.meta.url);' },
      logLevel: "silent",
    });
    add("backend/index.mjs", Buffer.from(result.outputFiles[0].contents));
    backendInputs = Object.keys(result.metafile.inputs);
    }
  }
  if (manifest.runtime?.uiEntry) {
    if (!(await lstat(join(source, "ui"))).isDirectory() || !(await lstat(join(source, "ui/index.js"))).isFile()) throw Error("Declared ui/index.js must be a regular file in a real directory");
    add("ui/index.js", await readFile(join(source, "ui/index.js")));
    // Browser modules may import sibling helpers (tokens, document helpers); ship the whole ui directory.
    const addUiAsset = async (name: string): Promise<void> => {
      if (name === "index.js") return;
      const path = join(source, "ui", name);
      const info = await lstat(path);
      if (info.isDirectory()) { for (const child of (await readdir(path)).sort()) await addUiAsset(`${name}/${child}`); return; }
      if (info.isFile()) add(`ui/${name}`, await readFile(path));
      else throw Error(`ui/${name} is a link or special file and cannot be shipped`);
    };
    for (const name of (await readdir(join(source, "ui"))).sort()) await addUiAsset(name);
  }
  const assets = async (directory: string, prefix: string): Promise<void> => {
    for (const name of (await readdir(directory)).sort()) {
      const relative = `${prefix}/${name}`, path = join(directory, name), info = await lstat(path);
      if (isPrivatePackPath(relative)) throw Error(`Private file in shipped assets: ${relative}`);
      if (relative === "assets/fleet-source") {
        // Rebuilding an installed payload must replace, not recursively snapshot, its source cache.
        if (!info.isDirectory()) throw Error("assets/fleet-source must not be a link or file");
        let cached;
        try { cached = JSON.parse(await readFile(join(path, "fleet-pack.json"), "utf8")); }
        catch { throw Error("assets/fleet-source is reserved for generated editable pack sources"); }
        if (cached?.id !== manifest.id) throw Error("assets/fleet-source belongs to a different pack");
        continue;
      }
      if (info.isDirectory()) await assets(path, relative);
      else if (info.isFile()) {
        if (info.size + total > MAX_PACK_ARCHIVE) throw Error("Pack assets exceed 64 MiB");
        add(relative, await readFile(path));
      } else throw Error(`Links and special files cannot be shipped: ${relative}`);
    }
  };
  try {
    const path = join(source, "assets");
    if (!(await lstat(path)).isDirectory()) throw Error("assets must be a real directory");
    await assets(path, "assets");
  } catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
  const sourcePrefix = "assets/fleet-source";
  add(`${sourcePrefix}/fleet-pack.json`, raw);
  const copySourceFile = async (name: string) => {
    if (files.has(`${sourcePrefix}/${name}`)) return;
    if (isPrivatePackPath(name)) return;
    const path = join(source, name), info = await lstat(path);
    if (!info.isFile() || await realpath(path) !== path) throw Error(`Source must be a regular file without links: ${name}`);
    if (info.size + total > MAX_PACK_ARCHIVE) throw Error("Pack sources exceed 64 MiB");
    add(`${sourcePrefix}/${name}`, await readFile(path));
  };
  const sourceTree = async (directory: string, prefix: string): Promise<void> => {
    for (const name of (await readdir(directory)).sort()) {
      const rel = `${prefix}/${name}`;
      if (isPrivatePackPath(rel) || name === "dist") continue;
      const path = join(directory, name), info = await lstat(path);
      if (info.isDirectory()) await sourceTree(path, rel);
      else if (!info.isFile()) throw Error(`Links and special files cannot be shipped as source: ${rel}`);
      else if (/\.(?:[cm]?[jt]sx?|json|md)$/.test(name) && (rel !== "backend/index.mjs" || path === backendEntry))
        await copySourceFile(rel);
    }
  };
  if (backendEntry) await sourceTree(join(source, "backend"), "backend");
  const testsDirectory = join(source, "tests");
  let testsExist = false;
  try {
    if (!(await lstat(testsDirectory)).isDirectory()) throw Error("tests must be a real directory");
    testsExist = true;
  } catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
  if (testsExist) await sourceTree(testsDirectory, "tests");
  for (const input of backendInputs) {
    const rel = relative(source, resolve(source, input));
    if (!rel || rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel) || isPrivatePackPath(rel)) continue;
    await copySourceFile(rel.split(sep).join("/"));
  }
  if (manifest.runtime?.uiEntry) await copySourceFile("ui/index.js");
  for (const name of ["package.json", "package-lock.json", "tsconfig.json"]) {
    try { await copySourceFile(name); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
  }
  const archive = createPackArchive(files), validation = inspectPack(archive, versions);
  if (validation.static.status !== "passed") throw Error(validation.static.errors.join("; "));
  const path = resolve(output ?? join(source, "dist", `${manifest.id}-${manifest.version}.zip`));
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, archive, { mode: 0o600 });
  return { path, validation };
}

if (process.argv[1] && /[\\/]scripts[\\/]build-pack\.[cm]?[jt]s$/.test(process.argv[1]) && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const args = process.argv.slice(2);
  let directory: string | undefined, output: string | undefined, json = false;
  try {
    for (let n = 0; n < args.length; n++) {
      if (args[n] === "--json") json = true;
      else if (args[n] === "--out" && args[n + 1] && !args[n + 1].startsWith("--")) output = args[++n];
      else if (!args[n].startsWith("-") && !directory) directory = args[n];
      else throw Error("Usage: build-pack.ts DIR [--out ZIP] [--json]");
    }
    if (!directory) throw Error("Usage: build-pack.ts DIR [--out ZIP] [--json]");
    const result = await buildPack(directory, output);
    console.log(json ? JSON.stringify(result) : `Built ${result.path}\nSHA256 ${result.validation.sha256}\nRuntime: not-run (use validate-pack.ts --runtime)`);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (json) console.log(JSON.stringify({ error: message })); else console.error(message);
    process.exitCode = 1;
  }
}
