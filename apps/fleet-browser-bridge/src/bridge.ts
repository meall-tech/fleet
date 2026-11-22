import { randomBytes, timingSafeEqual } from "node:crypto";
import { constants } from "node:fs";
import { mkdir, open, readFile } from "node:fs/promises";
import { createServer as httpServer, type IncomingMessage, type RequestListener } from "node:http";
import { createServer as httpsServer } from "node:https";
import { isAbsolute, dirname } from "node:path";
import { WebSocketServer, WebSocket } from "ws";
import { launchChromium } from "../../../packs/browser/backend/cdp.js";

export interface BridgeOptions {
  profile: string;
  consentProfile: boolean;
  tokenFile: string;
  bind?: string;
  port?: number;
  allowNetwork?: boolean;
  tlsCert?: string;
  tlsKey?: string;
  advertiseOrigin?: string;
  executable?: string;
  headless?: boolean;
  noSandbox?: boolean;
}
export interface BrowserBridge { origin: string; tokenFile: string; close(): Promise<void> }
const equal = (value: string, expected: string) => {
  const bytes = Buffer.from(value); const wanted = Buffer.from(expected);
  return bytes.length === wanted.length && timingSafeEqual(bytes, wanted);
};
export async function privateToken(path: string): Promise<string> {
  if (!isAbsolute(path)) throw new Error("--token-file must be absolute");
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  let file;
  let created = false;
  try { file = await open(path, constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY | constants.O_NOFOLLOW, 0o600); created = true; }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  }
  try {
    const info = await file.stat();
    if (!info.isFile() || (info.mode & 0o777) !== 0o600 || (process.getuid && info.uid !== process.getuid()) || info.nlink !== 1) throw new Error("Bridge token must be an owner-only regular file (0600), not linked or shared");
    if (created) {
      const token = randomBytes(32).toString("hex");
      await file.writeFile(`${token}\n`); await file.sync(); return token;
    }
    if (info.size > 256) throw new Error("Invalid bridge token file");
    const token = (await file.readFile("utf8")).trim();
    if (!/^[a-f0-9]{64}$/.test(token)) throw new Error("Invalid bridge token file");
    return token;
  } finally { await file.close(); }
}

/** Launches only the explicitly consented profile, over a private CDP pipe. Never attaches a running personal DevTools port. */
export async function startBridge(options: BridgeOptions): Promise<BrowserBridge> {
  if (!options.consentProfile || !isAbsolute(options.profile)) throw new Error("An absolute --profile and --consent-profile are required; this grants full control of that profile");
  const bind = options.bind ?? "127.0.0.1";
  if (!["127.0.0.1", "::1", "localhost"].includes(bind) && (!options.allowNetwork || !options.tlsCert || !options.tlsKey)) throw new Error("Remote binding requires --allow-network, --tls-cert and --tls-key");
  if (Boolean(options.tlsCert) !== Boolean(options.tlsKey)) throw new Error("Supply both --tls-cert and --tls-key");
  if (["0.0.0.0", "::"].includes(bind) && !options.advertiseOrigin) throw new Error("Wildcard binding requires --origin with the HTTPS origin clients will use");
  const port = options.port ?? 9223;
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error("Invalid bridge port");
  const advertised = options.advertiseOrigin ? new URL(options.advertiseOrigin) : undefined;
  if (advertised && (advertised.protocol !== (options.tlsCert ? "https:" : "http:") || advertised.username || advertised.password || advertised.pathname !== "/" || advertised.search || advertised.hash))
    throw new Error("--origin must be an origin with the bridge's HTTP(S) scheme and no credentials or path");
  const token = await privateToken(options.tokenFile);
  const tls = options.tlsCert && options.tlsKey ? { cert: await readFile(options.tlsCert), key: await readFile(options.tlsKey) } : undefined;
  const browser = await launchChromium({ profile: options.profile, executable: options.executable, headless: options.headless ?? false, noSandbox: options.noSandbox });
  const sockets = new WebSocketServer({ noServer: true, maxPayload: 8 * 1024 * 1024, perMessageDeflate: false, handleProtocols: (protocols) => protocols.has(`fleet-browser.${token}`) ? `fleet-browser.${token}` : false });
  let origin = "";
  const validHost = (request: IncomingMessage) => request.headers.host === new URL(origin).host;
  const authorized = (request: IncomingMessage) => validHost(request) && !request.headers.origin && equal(request.headers.authorization ?? "", `Bearer ${token}`);
  const handle: RequestListener = (request, response) => {
    response.setHeader("Cache-Control", "no-store"); response.setHeader("X-Content-Type-Options", "nosniff");
    response.setHeader("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'");
    if (!authorized(request)) { response.writeHead(401); response.end("Unauthorized"); return; }
    if (request.method !== "GET" || !["/json/version", "/json", "/json/list"].includes(request.url ?? "")) { response.writeHead(404); response.end(); return; }
    response.setHeader("Content-Type", "application/json");
    const webSocketDebuggerUrl = `${origin.replace(/^http/, "ws")}/cdp`;
    response.end(JSON.stringify(request.url === "/json/version" ? { Browser: "Fleet authorized Chromium companion", "Protocol-Version": "1.3", webSocketDebuggerUrl } : [{ id: "fleet-browser", type: "browser", title: "Explicitly authorized profile", webSocketDebuggerUrl }]));
  };
  const server = tls ? httpsServer(tls, handle) : httpServer(handle);
  server.on("upgrade", (request, socket, head) => {
    const protocols = (request.headers["sec-websocket-protocol"] ?? "").split(",").map((value) => value.trim());
    if (!validHost(request) || request.headers.origin || request.url !== "/cdp" || !protocols.some((value) => equal(value, `fleet-browser.${token}`))) { socket.end("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n"); return; }
    sockets.handleUpgrade(request, socket, head, (client) => sockets.emit("connection", client, request));
  });
  sockets.on("connection", (client) => {
    const targets = new Set<string>();
    const sessions = new Set<string>();
    let inflight = 0;
    const send = (message: object) => {
      if (client.readyState !== WebSocket.OPEN) return;
      if (client.bufferedAmount > 32 * 1024 * 1024) { client.close(1013, "Slow browser client"); return; }
      client.send(JSON.stringify(message));
    };
    const unsubscribe = browser.connection.onMessage((message) => {
      if (message.method && (message.sessionId ? sessions.has(message.sessionId) : true)) send(message);
    });
    client.on("message", (data, binary) => {
      let message: { id: number; method: string; params?: Record<string, unknown>; sessionId?: string };
      try {
        if (binary) throw new Error("Text CDP messages required");
        message = JSON.parse(data.toString());
        if (!message || !Number.isSafeInteger(message.id) || typeof message.method !== "string" || (message.sessionId !== undefined && !sessions.has(message.sessionId))) throw new Error("Invalid CDP request/session");
        if (message.method === "Browser.close") throw new Error("Stop the companion process to close its browser");
        if (++inflight > 128) throw new Error("Too many pending CDP requests");
      } catch { client.close(1008, "Invalid CDP request"); return; }
      void browser.connection.call(message.method, message.params ?? {}, message.sessionId).then(async (result) => {
        if (message.method === "Target.createTarget" && typeof result.targetId === "string") {
          targets.add(result.targetId);
          if (client.readyState !== WebSocket.OPEN) await browser.connection.call("Target.closeTarget", { targetId: result.targetId }).catch(() => undefined);
        }
        if (typeof result.sessionId === "string") sessions.add(result.sessionId);
        send({ id: message.id, result, ...(message.sessionId ? { sessionId: message.sessionId } : {}) });
      }, (error: Error) => send({ id: message.id, error: { code: -32000, message: error.message }, ...(message.sessionId ? { sessionId: message.sessionId } : {}) })).finally(() => { inflight--; }).catch(() => client.close(1011, "Browser proxy failed"));
    });
    client.on("error", () => client.close());
    client.once("close", () => {
      unsubscribe();
      for (const targetId of targets) void browser.connection.call("Target.closeTarget", { targetId }).catch(() => undefined);
      for (const sessionId of sessions) void browser.connection.call("Target.detachFromTarget", { sessionId }).catch(() => undefined);
    });
  });
  try {
    const { promise, resolve, reject } = Promise.withResolvers<void>();
    server.once("error", reject); server.listen(port, bind, resolve); await promise; server.off("error", reject);
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Bridge did not bind a TCP address");
    origin = advertised?.origin ?? `${tls ? "https" : "http"}://${bind.includes(":") ? `[${bind}]` : bind}:${address.port}`;
  } catch (error) { await browser.close(); sockets.close(); throw error; }
  let stopped: Promise<void> | undefined;
  const close = () => stopped ??= (async () => {
    for (const client of sockets.clients) client.terminate();
    sockets.close();
    const { promise, resolve } = Promise.withResolvers<void>();
    server.close(() => resolve()); server.closeAllConnections();
    await browser.close(); await promise;
  })();
  browser.process.once("exit", () => { void close(); });
  return { origin, tokenFile: options.tokenFile, close };
}
