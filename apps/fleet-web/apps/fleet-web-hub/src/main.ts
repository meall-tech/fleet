// Fleet web hub: the local device registry, live status, token-injecting REST proxy,
// and one multiplexed SSE stream per browser tab. Agents live on device backends.
import express from "express";
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import { hostname, networkInterfaces } from "node:os";
import { NetworkRegistry } from "../../../../fleet-sdk/src/node/registry.js";
import { resolveCheckoutRoot } from "../../../../fleet-sdk/src/node/source-checkout.js";
import { DeviceMonitor } from "./monitor.js";
import { StreamMux } from "./mux.js";
import { proxy } from "./proxy.js";
import { guard } from "./guard.js";
import { seedFromConfig } from "./seed.js";
import { dockerIsPaused, mountManagement, operatorAuthorization } from "./manage.js";
import { SubscriptionStore } from "./push-subscriptions.js";
import { loadVapidKeys } from "./push-vapid.js";
import { loadPushRegistrationToken } from "./push-registration.js";
import { mountPush } from "./push.js";
import { PushWatcher } from "./push-watcher.js";
import { mountStaticWeb } from "./web-static.js";
// #193: the hub reports the same single Fleet release version as the core
// (`fleet --version`, core /healthz, device payload): the shared
// fleet-backend/package.json, written only by the release sync script.
import { FLEET_VERSION } from "../../../../fleet-backend/src/version.js";

const args = process.argv.slice(2);
const option = (key: string, fallback: string) => {
  const i = args.indexOf(key);
  if (i < 0) return fallback;
  if (!args[i + 1] || args[i + 1].startsWith("--")) throw Error(`${key} needs a value`);
  return args[i + 1];
};
// #175 single-binary distribution: in a compiled binary import.meta.url points
// into the executable, so the hub anchors on FLEET_HUB_APP_DIR (set by the
// binary's `ui` subcommand to the invocation directory). Checkout mode is unchanged.
const appDir = process.env.FLEET_HUB_APP_DIR ?? fileURLToPath(new URL("../../../", import.meta.url));
const port = Number(option("--port", process.env.FLEET_HUB_PORT ?? "4781"));
const host = option("--host", process.env.FLEET_HUB_HOST ?? "127.0.0.1");

const registry = new NetworkRegistry();
const configFile = seedFromConfig(registry, appDir);
const managementFile =
  configFile ?? resolve(process.env.FLEET_NETWORK_FILE ?? "fleet-network.yaml");
const checkoutRoot = resolveCheckoutRoot(appDir, managementFile, process.env.FLEET_CHECKOUT_ROOT) ?? process.env.FLEET_DEPLOYMENT_SOURCE_ROOT;
const monitor = new DeviceMonitor(registry, (id) => dockerIsPaused(managementFile, id));
monitor.start();
const mux = new StreamMux(registry, monitor);

// Web Push (#95): VAPID keys live in the hub data dir (FLEET_HOME) unless
// overridden by environment, subscriptions persist next to them, and the
// watcher owns all upstream/poll detection so device backends stay untouched.
const vapidKeys = loadVapidKeys(process.env.FLEET_HOME ?? "", process.env);
// #97: scoped push-registration token, persisted next to the VAPID keys so
// remote browsers keep subscribing across hub restarts; no auto-rotation.
const registrationToken = loadPushRegistrationToken(process.env.FLEET_HOME ?? "", process.env);
const subscriptions = new SubscriptionStore(
  resolve(process.env.FLEET_HOME ?? "", "push-subscriptions.json"),
);
const authorization = operatorAuthorization(host, process.env);
const watcher = new PushWatcher({
  registry,
  monitor,
  presences: () => mux.presences(),
  store: subscriptions,
  keys: vapidKeys,
});

const allowedHosts = new Set([`localhost:${port}`, `127.0.0.1:${port}`, `[::1]:${port}`]);
// Explicit reverse-proxy authorities; retain Host and same-origin CSRF checks.
for (const authority of (process.env.FLEET_HUB_ALLOWED_HOSTS ?? "").split(",")) {
  const value = authority.trim().toLowerCase();
  if (value) allowedHosts.add(value);
}
if (host !== "127.0.0.1" && host !== "localhost") {
  allowedHosts.add(`${hostname().toLowerCase()}:${port}`);
  allowedHosts.add(
    `${hostname()
      .toLowerCase()
      .replace(/\.local$/, "")}.local:${port}`,
  );
  for (const addresses of Object.values(networkInterfaces()))
    for (const a of addresses ?? [])
      if (a.family === "IPv4") allowedHosts.add(`${a.address}:${port}`);
}

const err = (code: string, message: string) => ({ error: { code, message } });
type Handler = (req: express.Request, res: express.Response) => unknown;
const safe =
  (fn: Handler): express.RequestHandler =>
  async (req, res) => {
    try {
      await fn(req, res);
    } catch (e) {
      const status = (e as { status?: number }).status ?? 400;
      if (!res.headersSent)
        res
          .status(status)
          .json(err(status === 404 ? "not_found" : "invalid", (e as Error).message));
    }
  };

const app = express();
app.disable("x-powered-by");
// #193: open runtime version surface so the Web UI About section shows the
// deployed Fleet version instead of a stale build-time constant. Same value the
// core's /healthz reports; the version string is not sensitive.
app.get("/healthz", (_req, res) => res.json({ ok: true, version: FLEET_VERSION }));
app.use("/api", guard(allowedHosts), express.json({ limit: "256kb" }));

app.get("/api/network", (_req, res) => res.json({ configFile, devices: monitor.network() }));
mountManagement(
  app,
  managementFile,
  host,
  registry,
  monitor,
  checkoutRoot ?? appDir,
  authorization,
);
mountPush(app, {
  keys: vapidKeys,
  store: subscriptions,
  authorize: authorization.authorize,
  registrationToken,
});
app.post(
  "/api/devices/:id/check",
  safe(async (req, res) => {
    const id = String(req.params.id);
    if (!registry.get(id)) throw Object.assign(Error(`No device ${id}`), { status: 404 });
    monitor.check(id);
    res.json(await monitor.settled(id));
  }),
);
app.get("/api/ui-state/:key", (req, res) =>
  res.json({ value: registry.uiGet(String(req.params.key)) ?? null }),
);
app.put(
  "/api/ui-state/:key",
  safe((req, res) => {
    registry.uiSet(String(req.params.key), req.body?.value ?? null);
    res.json({ ok: true });
  }),
);
app.get("/api/stream", (req, res) => mux.open(req, res));
app.put(
  "/api/stream/:streamId",
  safe((req, res) => res.json(mux.subscribe(String(req.params.streamId), req.body))),
);
// Presence heartbeat (#99, #103): refreshes the 25 s freshness window (12 s
// cadence from the tab) without touching the subscription set.
app.put(
  "/api/stream/:streamId/heartbeat",
  safe((req, res) => res.json(mux.heartbeat(String(req.params.streamId), req.body))),
);
// sendBeacon unload fallback (#103): the tab beacon-POSTs a small focused:false
// presence JSON when a fetch PUT may not complete during unload. Same stamping
// as the heartbeat, no subscription changes.
app.post(
  "/api/stream/:streamId/presence",
  safe((req, res) => res.json(mux.heartbeat(String(req.params.streamId), req.body))),
);
app.all("/api/devices/:id/v1/{*rest}", proxy(registry, monitor));
app.use("/api", (_req, res) => res.status(404).json(err("not_found", "API route not found")));

const server = createServer(app);
let vite: Awaited<ReturnType<(typeof import("vite"))["createServer"]>> | undefined;
if (args.includes("--dev")) {
  // Non-literal specifier keeps the dev-only bundler out of the compiled
  // binary (issue #175); `--dev` is a checkout-mode flag.
  const viteSpecifier = process.env.FLEET_HUB_DEV_VITE ?? "vite";
  const { createServer: createVite } = (await import(viteSpecifier)) as typeof import("vite");
  vite = await createVite({
    configFile: resolve(appDir, "apps/fleet-web-fe/vite.config.ts"),
    // Vite validates Host headers itself and compares bare hostnames; the hub's
    // allowed authorities carry ports (FLEET_HUB_ALLOWED_HOSTS), so strip them.
    server: {
      middlewareMode: true,
      hmr: { server },
      allowedHosts: [...allowedHosts].map((authority) => authority.replace(/:\d+$/, "").replace(/^\[/, "").replace(/\]$/, "")),
    },
  });
  app.use(vite.middlewares);
} else {
  // #175: serves embedded assets inside the compiled binary; checkout mode
  // keeps the original express.static(dist) + index.html fallback behavior.
  await mountStaticWeb(app, resolve(appDir, "apps/fleet-web-fe/dist"));
}

server.listen(port, host, () => {
  console.log(`Durable Pi hub: http://${host === "0.0.0.0" ? "localhost" : host}:${port}`);
  watcher.start();
  console.log(
    `registry: ${registry.path}${configFile ? `  config: ${configFile}` : "  (no fleet-network.yaml)"}`,
  );
  console.log(
    `devices: ${
      registry
        .list()
        .map((d) => d.id)
        .join(", ") || "none"
    }`,
  );
  if (host !== "127.0.0.1" && host !== "localhost")
    console.warn(
      `WARNING: the hub is listening on ${host}. Anyone who can reach it can drive every device it holds tokens for.`,
    );
});

let closing = false;
const shutdown = async () => {
  if (closing) return;
  closing = true;
  watcher.stop();
  monitor.stop();
  server.close();
  server.closeAllConnections();
  await vite?.close();
  registry.close();
  process.exit(0);
};
process.on("SIGTERM", () => void shutdown());
process.on("SIGINT", () => void shutdown());
