import { spawn, type ChildProcess } from "node:child_process";
import { access, mkdir, chmod } from "node:fs/promises";
import { constants } from "node:fs";
import { resolve } from "node:path";
import type { Readable, Writable } from "node:stream";

export type CdpMessage = { id?: number; method?: string; params?: Record<string, unknown>; result?: Record<string, unknown>; error?: { message: string }; sessionId?: string };
export class CdpConnection {
  private nextId = 0;
  private pending = new Map<number, { resolve: (value: Record<string, unknown>) => void; reject: (error: Error) => void; timer: NodeJS.Timeout }>();
  private listeners = new Set<(message: CdpMessage) => void>();
  private closed = false;
  constructor(private send: (value: string) => void, private closeTransport: () => void) {}
  receive(value: string) {
    let message: CdpMessage;
    try { message = JSON.parse(value); } catch { this.disconnect(new Error("Invalid CDP message")); return; }
    if (!message || typeof message !== "object" || Array.isArray(message)) { this.disconnect(new Error("Invalid CDP object")); return; }
    if (message.id !== undefined) {
      const waiting = this.pending.get(message.id);
      if (waiting) {
        clearTimeout(waiting.timer); this.pending.delete(message.id);
        if (message.error) waiting.reject(new Error(message.error.message)); else waiting.resolve(message.result ?? {});
      }
    }
    for (const listener of this.listeners) listener(message);
  }
  onMessage(listener: (message: CdpMessage) => void) { this.listeners.add(listener); return () => this.listeners.delete(listener); }
  async call(method: string, params: object = {}, sessionId?: string): Promise<Record<string, unknown>> {
    if (this.closed) throw new Error("Browser connection is closed");
    const id = ++this.nextId;
    const { promise, resolve, reject } = Promise.withResolvers<Record<string, unknown>>();
    const timer = setTimeout(() => { this.pending.delete(id); reject(new Error(`CDP ${method} timed out; the external action may already have happened`)); }, 60_000);
    this.pending.set(id, { resolve, reject, timer });
    try { this.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) })); }
    catch (error) { clearTimeout(timer); this.pending.delete(id); reject(error); }
    return promise;
  }
  disconnect(error = new Error("Browser disconnected")) {
    if (this.closed) return; this.closed = true;
    for (const waiting of this.pending.values()) { clearTimeout(waiting.timer); waiting.reject(error); }
    this.pending.clear(); this.closeTransport();
  }
  get connected() { return !this.closed; }
  close() { this.disconnect(); }
}

export async function chromiumExecutable(explicit?: string) {
  const candidates = explicit ? [explicit] : [process.env.FLEET_CHROMIUM, "/usr/bin/chromium", "/usr/bin/chromium-browser", "/usr/bin/google-chrome", "/opt/google/chrome/chrome"].filter(Boolean) as string[];
  for (const path of candidates) { try { await access(path, constants.X_OK); return path; } catch {} }
  throw new Error("Chromium not found. Install Chromium or set FLEET_CHROMIUM to its executable path.");
}
export async function launchChromium(options: { profile: string; executable?: string; headless?: boolean; noSandbox?: boolean }): Promise<{ connection: CdpConnection; process: ChildProcess; close: () => Promise<void> }> {
  const profile = resolve(options.profile);
  await mkdir(profile, { recursive: true, mode: 0o700 }); await chmod(profile, 0o700);
  const executable = await chromiumExecutable(options.executable);
  const child = spawn(executable, [
    `--user-data-dir=${profile}`, "--remote-debugging-pipe", "--no-first-run", "--no-default-browser-check", "--disable-background-networking",
    ...(options.headless !== false ? ["--headless=new"] : []), ...(options.noSandbox ? ["--no-sandbox"] : []), "about:blank",
  ], { stdio: ["ignore", "ignore", "pipe", "pipe", "pipe"] });
  // CDP pipe does not open an unauthenticated TCP DevTools endpoint.
  const input = child.stdio[3] as Writable;
  const output = child.stdio[4] as Readable;
  const connection = new CdpConnection((value) => input.write(`${value}\0`), () => { child.kill("SIGTERM"); });
  input.on("error", (error) => connection.disconnect(error));
  output.on("error", (error) => connection.disconnect(error));
  let buffer = Buffer.alloc(0);
  output.on("data", (chunk: Buffer) => {
    buffer = Buffer.concat([buffer, chunk]);
    if (buffer.length > 256 * 1024 * 1024) { connection.disconnect(new Error("CDP message exceeds 256 MiB")); return; }
    let end: number;
    while ((end = buffer.indexOf(0)) !== -1) { const value = buffer.subarray(0, end).toString(); buffer = buffer.subarray(end + 1); connection.receive(value); }
  });
  let stderr = "";
  child.stderr?.on("data", (chunk) => { stderr = (stderr + chunk.toString()).slice(-2048); });
  child.on("error", (error) => connection.disconnect(error));
  child.on("exit", () => connection.disconnect(new Error(`Chromium exited${stderr ? `: ${stderr}` : ""}`)));
  try { await connection.call("Browser.getVersion"); } catch (error) { connection.close(); throw error; }
  return { connection, process: child, close: async () => {
    connection.close();
    if (child.exitCode !== null || child.signalCode !== null) return;
    const { promise, resolve } = Promise.withResolvers<void>();
    const timer = setTimeout(() => { child.kill("SIGKILL"); resolve(); }, 3000);
    child.once("exit", () => { clearTimeout(timer); resolve(); });
    await promise;
  } };
}

export function bridgeEndpoint(value: string) {
  const endpoint = new URL(value);
  const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(endpoint.hostname);
  if ((endpoint.protocol !== "https:" && !(endpoint.protocol === "http:" && loopback)) || endpoint.username || endpoint.password || endpoint.search || endpoint.hash || endpoint.pathname !== "/")
    throw new Error("Bridge endpoint must be an HTTPS origin (HTTP is allowed only on loopback), without credentials or a path");
  return endpoint;
}
export async function connectBridge(endpointValue: string, token: string) {
  const endpoint = bridgeEndpoint(endpointValue);
  if (!/^[a-f0-9]{64}$/.test(token)) throw new Error("Bridge token must be the 64-character token printed in its private token file");
  const response = await fetch(new URL("/json/version", endpoint), { headers: { authorization: `Bearer ${token}` }, redirect: "error", signal: AbortSignal.timeout(15_000) });
  if (!response.ok) throw new Error(`Bridge authentication/discovery failed (${response.status})`);
  const discovery = await response.json() as { webSocketDebuggerUrl?: string };
  const socketUrl = new URL(discovery.webSocketDebuggerUrl ?? "/cdp", endpoint);
  // Never send the bridge secret to a discovery-supplied host.
  if (socketUrl.host !== endpoint.host || socketUrl.protocol !== (endpoint.protocol === "https:" ? "wss:" : "ws:")) throw new Error("Bridge returned a cross-origin WebSocket endpoint");
  const socket = new WebSocket(socketUrl, [`fleet-browser.${token}`]);
  const connection = new CdpConnection((value) => socket.send(value), () => socket.close());
  socket.addEventListener("message", (event) => { if (typeof event.data === "string") connection.receive(event.data); });
  socket.addEventListener("close", () => connection.disconnect());
  socket.addEventListener("error", () => connection.disconnect(new Error("Bridge WebSocket failed")));
  const { promise, resolve, reject } = Promise.withResolvers<void>();
  const timer = setTimeout(() => { connection.close(); reject(new Error("Bridge WebSocket timed out")); }, 15_000);
  socket.addEventListener("open", () => { clearTimeout(timer); resolve(); }, { once: true });
  socket.addEventListener("error", () => { clearTimeout(timer); reject(new Error("Bridge WebSocket authentication failed")); }, { once: true });
  socket.addEventListener("close", () => { clearTimeout(timer); reject(new Error("Bridge WebSocket closed before connection")); }, { once: true });
  try { await promise; await connection.call("Browser.getVersion"); }
  catch (error) { connection.close(); throw error; }
  return connection;
}
