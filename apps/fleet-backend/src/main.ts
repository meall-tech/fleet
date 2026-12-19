// Fleet backend: one device of the Durable Agent Network.
import express from "express";
import { createServer } from "node:http";
import { networkInterfaces } from "node:os";
import { loadConfig } from "./config.js";
import { Store } from "./store.js";
import { bearerAuth } from "./auth.js";
import { errorMiddleware } from "./errors.js";
import { v1 } from "./routes.js";
import { EMBEDDED_UI_AVAILABLE, startEmbeddedHub } from "#embedded-hub";
import { dirname, isAbsolute, join, resolve } from "node:path";

const config = loadConfig();
// Deno-compiled binary (#174): also serve the web UI hub (embedded prebuilt
// frontend) on FLEET_HUB_HOST/FLEET_HUB_PORT, like `./fleet ui` does in checkout
// mode. Checkout mode never calls this (stub + Deno check) so behavior there is
// identical to before.
let hubAvailable = false;
if (isDenoRuntime()) {
  if (EMBEDDED_UI_AVAILABLE) {
    await startEmbeddedHub({
      configDirs: hubConfigDirs(),
      managementFileFallback: defaultManagementFile(),
    });
    hubAvailable = true;
  } else {
    console.warn("Embedded web UI unavailable in this build; backend API only.");
  }
}
const store = await Store.open({
  dataDir: config.dataDir,
  startDirs: config.startDirs,
  name: config.name,
  provider: config.provider,
  packBundleDir: config.packBundleDir,
  packBundleRefresh: config.packBundleRefresh,
});

const app = express();
app.disable("x-powered-by");
app.get("/healthz", (_req, res) => res.json({ ok: true }));
const api = v1(store);
app.use("/v1/packs/install", bearerAuth(config.token), express.raw({ type: ["application/zip", "application/octet-stream"], limit: "64mb" }));
app.use("/v1", bearerAuth(config.token), express.json({ limit: "256kb" }), api);
app.use((_req, res) => res.status(404).json({ error: { code: "not_found", message: "Route not found" } }));
app.use(errorMiddleware);

const server = createServer(app);
server.keepAliveTimeout = 65_000;
server.listen(config.port, config.host, () => {
  console.log(`Fleet backend "${config.name}" (uid ${store.uid}) on http://${config.host}:${config.port}`);
  console.log(`data: ${config.dataDir}  start dirs: ${config.startDirs.join(", ")}  provider: ${config.provider}`);
  if (config.host === "0.0.0.0")
    for (const addresses of Object.values(networkInterfaces()))
      for (const a of addresses ?? [])
        if (a.family === "IPv4" && !a.internal) console.log(`LAN: http://${a.address}:${config.port}`);
  if (hubAvailable)
    console.log(`web UI: http://${process.env.FLEET_HUB_HOST ?? "127.0.0.1"}:${process.env.FLEET_HUB_PORT ?? "14781"}/`);
});

/** The compiled binary runs on Deno; checkout mode runs on Node. */
function isDenoRuntime(): boolean {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return typeof (globalThis as any).Deno !== "undefined";
}

/** Where the embedded hub looks for fleet-network.yaml: FLEET_NETWORK_FILE's
 *  directory if set, else FLEET_HOME, else the working directory. */
function hubConfigDirs(): string[] {
  const explicit = process.env.FLEET_NETWORK_FILE;
  const explicitDir = explicit ? dirname(explicit) : undefined;
  return [explicitDir, process.env.FLEET_HOME, process.cwd()].filter((dir): dir is string => Boolean(dir));
}

/** Management/config file used when no fleet-network.yaml is found in the hub config dirs. */
function defaultManagementFile(): string {
  const explicit = process.env.FLEET_NETWORK_FILE;
  if (explicit) return isAbsolute(explicit) ? explicit : resolve(explicit);
  const home = process.env.FLEET_HOME;
  return home ? join(home, "fleet-network.yaml") : join(process.cwd(), "fleet-network.yaml");
}

let closing = false;
const shutdown = async () => {
  if (closing) return;
  closing = true;
  server.close();
  server.closeAllConnections();
  await store.close();
  process.exit(0);
};
process.on("SIGTERM", () => void shutdown());
process.on("SIGINT", () => void shutdown());
