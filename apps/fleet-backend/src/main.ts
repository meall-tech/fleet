// Fleet backend: one device of the Durable Agent Network.
import express from "express";
import { createServer } from "node:http";
import { networkInterfaces } from "node:os";
import { loadConfig } from "./config.js";
import { Store } from "./store.js";
import { bearerAuth } from "./auth.js";
import { errorMiddleware } from "./errors.js";
import { v1 } from "./routes.js";
// #193: /healthz reports the same release-train version `fleet --version` prints.
import { FLEET_VERSION } from "./version.js";
// #175: the binary runs from systemd/launchd with a minimal PATH; every spawned
// job worker inherits this process's env, so adopt the user's login-shell PATH
// (filtered to safe absolute entries) with a static probe as fallback.
import { adoptUserShellPath, augmentToolPath, discoverToolPath, pathResolvesNpm } from "./tool-path.js";

const adopted = await adoptUserShellPath();
// Merge both sources: the login-shell PATH (where most managers register) and
// the static probe (which finds nvm/mise/bun/cargo even when the login shell is
// non-interactive and skips them). augmentToolPath dedupes and keeps order.
augmentToolPath(process.env, [...(adopted ?? []), ...discoverToolPath()]);
if (adopted) {
  console.log(`Tool PATH: adopted ${adopted.length} dir(s) from the login shell`);
}
if (!pathResolvesNpm(process.env.PATH ?? "")) {
  console.error(
    "Warning: npm is not resolvable from PATH after tool discovery; " +
      "jobs that need npm/npx will fail. Ensure node version managers or npm are on a standard PATH.",
  );
}

const config = loadConfig();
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
app.get("/healthz", (_req, res) => res.json({ ok: true, version: FLEET_VERSION }));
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
});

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
