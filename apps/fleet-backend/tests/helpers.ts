import { mkdtemp, mkdir, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Store } from "../src/store.js";

export const delay = (ms: number) => new Promise((r) => setTimeout(r, ms));
export async function until(fn: () => Promise<boolean>, timeout = 15000, what = "condition") {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    if (await fn()) return;
    await delay(100);
  }
  throw Error(`Timed out waiting for ${what}`);
}
export const faux = { provider: "faux", modelId: "echo" };

export async function tempStore() {
  const root = await realpath(await mkdtemp(join(tmpdir(), "fleet-backend-")));
  await mkdir(join(root, "work", "project", "nested"), { recursive: true });
  const options = { dataDir: join(root, "data"), startDirs: [join(root, "work")], name: "test", provider: "faux" as const };
  return {
    root,
    work: join(root, "work"),
    options,
    open: () => Store.open(options),
    cleanup: () => rm(root, { recursive: true, force: true }),
  };
}

import { readFile } from "node:fs/promises";

/** The agent-safety pack archive, built once per process from packs/agent-safety. */
let safetyArchive: Promise<Buffer> | undefined;
export function agentSafetyArchive(): Promise<Buffer> {
  safetyArchive ??= (async () => {
    try { return await readFile(resolve(import.meta.dirname, "../../../dist/fleet-agent-safety.zip")); }
    catch {
      const { buildPack } = await import("../scripts/build-pack.js");
      const built = await buildPack(resolve(import.meta.dirname, "../../../packs/agent-safety"));
      return readFile(built.path);
    }
  })();
  return safetyArchive;
}

/** Install the agent-safety pack (agent-scope: available as soon as it is installed). */
export async function installSafetyPack(store: Store) {
  return store.packs.install(await agentSafetyArchive());
}

import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:net";
import { resolve } from "node:path";
import { randomBytes } from "node:crypto";

export async function freePort() {
  const probe = createServer();
  probe.listen(0, "127.0.0.1");
  await once(probe, "listening");
  const port = (probe.address() as { port: number }).port;
  await new Promise<void>((r) => probe.close(() => r()));
  return port;
}

export const newToken = () => `fleet_${randomBytes(32).toString("base64url")}`;

/** Boot the real backend as a child process (faux provider, temp FLEET_HOME). */
export async function bootServer(opts: { home: string; startDirs: string; token: string; port?: number; name?: string; cwd?: string; bundleDir?: string }) {
  const port = opts.port ?? (await freePort());
  const base = `http://127.0.0.1:${port}`;
  let child: ChildProcess | undefined;
  let output = "";
  const start = async () => {
    child = spawn(process.execPath, ["--import", "tsx", resolve(import.meta.dirname, "../src/main.ts"), "--port", String(port), "--host", "127.0.0.1"], {
      env: {
        ...process.env,
        // Tests are hermetic: the operator device's bundle env must not install packs into fixture servers.
        FLEET_PACK_BUNDLE_DIR: opts.bundleDir ? resolve(opts.bundleDir) : "",
        FLEET_PACK_BUNDLE_REFRESH: "",
        FLEET_HOME: opts.home,
        FLEET_ENV_FILE: resolve(opts.home, "none.env"),
        FLEET_TOKEN: opts.token,
        FLEET_PROVIDER: "faux",
        FLEET_START_DIRS: opts.startDirs,
        FLEET_DEVICE_NAME: opts.name ?? "test-device",
      },
      stdio: ["ignore", "pipe", "pipe"],
      cwd: opts.cwd ?? resolve(import.meta.dirname, ".."),
    });
    child.stdout?.on("data", (x) => (output += x));
    child.stderr?.on("data", (x) => (output += x));
    for (let i = 0; i < 200; i++) {
      try {
        if ((await fetch(`${base}/healthz`)).ok) return;
      } catch {}
      if (child.exitCode !== null) throw Error(output);
      await delay(100);
    }
    throw Error("Server did not start: " + output);
  };
  const stop = async (signal: NodeJS.Signals = "SIGTERM") => {
    if (child && child.exitCode === null) {
      const exited = once(child, "exit");
      child.kill(signal);
      await exited;
    }
  };
  await start();
  return { base, port, start, stop, output: () => output };
}
