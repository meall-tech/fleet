// Fleet web hub: the local device registry, live status, token-injecting REST proxy,
// and one multiplexed SSE stream per browser tab. Agents live on device backends.
//
// `startHub` is the single wiring point. The checkout launcher runs it through
// main.ts exactly as before (no behavior change); the deno-compiled fleet-backend
// binary imports it with a prebuilt embedded copy of the web frontend
// (scripts/build-backend-deno.mjs) so a single binary serves the UI hub too (#174).
import express from "express";
import { createServer } from "node:http";
import type { IncomingMessage, ServerResponse } from "node:http";
import { hostname, networkInterfaces } from "node:os";
import { resolve } from "node:path";
import { NetworkRegistry } from "../../../../fleet-sdk/src/node/registry.js";
import { tryLoadNetworkConfig } from "../../../../fleet-sdk/src/node/config.js";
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

export interface EmbeddedAsset {
  /** Base64-encoded file body (so the manifest is a plain JS module the esbuild bundle can inline). */
  base64: string;
  /** MIME type to serve it with. */
  type: string;
}

export interface HubOptions {
  /** Hub app dir (apps/fleet-web), used for the dev-mode Vite config. */
  appDir: string;
  port: number;
  host: string;
  /** Dev middleware mode (checkout `npm run dev` only; never embedded). */
  dev: boolean;
  /** Directories searched in order for fleet-network.yaml (finds the first that has one). */
  configDirs: string[];
  /** Management/config file used when no fleet-network.yaml is found in configDirs. */
  managementFileFallback: string;
  /** Repo root for device provisioning (docker/desktop flows). */
  repoRoot: string;
  /** Prebuilt frontend files keyed by request path; null/absent serves from disk (checkout). */
  embeddedAssets?: Record<string, EmbeddedAsset> | null;
}

/**
 * Serve the prebuilt frontend from the embedded manifest (deno-compiled binary).
 * Mirrors express.static + the SPA index.html fallback: unknown paths without a
 * file extension fall back to index.html so client-side routes work; unknown
 * asset paths 404. index.html is always served no-store (hashed assets get
 * long-lived cache headers because their names change per build).
 */
export function embeddedStatic(assets: Record<string, EmbeddedAsset>) {
  const cacheable = new Set([".js", ".css", ".svg", ".png", ".jpg", ".jpeg", ".gif", ".woff", ".woff2", ".ico", ".map"]);
  return function embeddedStatic(req: IncomingMessage, res: ServerResponse, next: () => void) {
    if (req.method !== "GET" && req.method !== "HEAD") return next();
    const url = new URL(req.url ?? "/", "http://embedded");
    let path = decodeURIComponent(url.pathname);
    if (path.length > 1 && path.endsWith("/")) path = path.slice(0, -1);
    const asset = assets[path];
    if (!asset) {
      // SPA fallback: only for navigation-ish paths (no dot in the last segment).
      const last = path.split("/").pop() ?? "";
      if (last.includes(".")) return next();
      const index = assets["/index.html"];
      if (!index) return next();
      res.setHeader("content-type", index.type);
      res.setHeader("cache-control", "no-store");
      res.end(Buffer.from(index.base64, "base64"));
      return;
    }
    if (cacheable.has(`.${path.split(".").pop()}`)) res.setHeader("cache-control", "public, max-age=31536000, immutable");
    else res.setHeader("cache-control", "no-store");
    res.setHeader("content-type", asset.type);
    res.end(Buffer.from(asset.base64, "base64"));
  };
}

export async function startHub(options: HubOptions): Promise<void> {
  const { appDir, port, host, dev, configDirs, managementFileFallback, repoRoot } = options;

  const registry = new NetworkRegistry();
  const configFile = configDirs.map((dir) => seedFromConfig(registry, dir)).find((file) => file !== undefined);
  const managementFile = configFile ?? managementFileFallback;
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
  app.use("/api", guard(allowedHosts), express.json({ limit: "256kb" }));

  app.get("/api/network", (_req, res) => res.json({ configFile, devices: monitor.network() }));
  mountManagement(
    app,
    managementFile,
    host,
    registry,
    monitor,
    repoRoot,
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
  if (dev) {
    const { createServer: createVite } = await import("vite");
    vite = await createVite({
      configFile: resolve(appDir, "apps/fleet-web-fe/vite.config.ts"),
      server: { middlewareMode: true, hmr: { server } },
    });
    app.use(vite.middlewares);
  } else if (options.embeddedAssets && Object.keys(options.embeddedAssets).length) {
    // Deno-compiled binary (#174): the prebuilt frontend ships inside the binary.
    app.use(embeddedStatic(options.embeddedAssets));
    app.get("/{*path}", (_req, res) => {
      const index = options.embeddedAssets!["/index.html"];
      if (!index) return res.status(404).json(err("not_found", "Embedded web UI is missing index.html"));
      res.setHeader("content-type", index.type);
      res.setHeader("cache-control", "no-store");
      res.end(Buffer.from(index.base64, "base64"));
    });
  } else {
    app.use(express.static(resolve(appDir, "apps/fleet-web-fe/dist")));
    app.get("/{*path}", (_req, res) =>
      res.sendFile(resolve(appDir, "apps/fleet-web-fe/dist/index.html")),
    );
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
}
