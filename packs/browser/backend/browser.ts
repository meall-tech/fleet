import { createHash } from "node:crypto";
import { mkdir, mkdtemp, open, rm } from "node:fs/promises";
import { join } from "node:path";
import { CdpConnection, connectBridge, launchChromium } from "./cdp.js";

export function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid CDP object");
  return value as Record<string, unknown>;
}
export function string(value: unknown): string { if (typeof value !== "string") throw new Error("Invalid CDP string"); return value; }
export function navigationUrl(value: string) {
  const url = new URL(value);
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) throw new Error("Browser URLs must use HTTP(S), without embedded credentials");
  return url.href;
}
export interface BrowserPage { connection: CdpConnection; sessionId: string; targetId: string }
export interface Pairing { endpoint: string; token: string }
export class BrowserManager {
  private connections = new Map<string, { connection: CdpConnection; close: () => Promise<void> }>();
  private pages = new Map<string, BrowserPage>();
  private queues = new Map<string, Promise<unknown>>();
  private opening = new Map<string, Promise<CdpConnection>>();
  constructor(private dataDir: string, private pairing: Pairing | undefined, private executable?: string, private noSandbox = false) {}
  async setPairing(pairing?: Pairing) { await this.close(); this.pairing = pairing; }
  status() { return { mode: this.pairing ? "paired" : "managed", endpoint: this.pairing?.endpoint, connections: [...this.connections.values()].filter((item) => item.connection.connected).length }; }
  async connection(key: string): Promise<CdpConnection> {
    const active = this.connections.get(key);
    if (active?.connection.connected) return active.connection;
    const pending = this.opening.get(key); if (pending) return pending;
    const opening = (async () => {
      if (this.pairing) {
        const connection = await connectBridge(this.pairing.endpoint, this.pairing.token);
        this.connections.set(key, { connection, close: async () => connection.close() }); return connection;
      }
      const profile = join(this.dataDir, "profiles", createHash("sha256").update(key).digest("hex"));
      const browser = await launchChromium({ profile, executable: this.executable, noSandbox: this.noSandbox });
      this.connections.set(key, { connection: browser.connection, close: browser.close }); return browser.connection;
    })();
    this.opening.set(key, opening);
    try { return await opening; } finally { this.opening.delete(key); }
  }
  async page(key: string): Promise<BrowserPage> {
    const connection = await this.connection(key);
    const current = this.pages.get(key);
    if (current?.connection === connection && connection.connected) {
      try { await connection.call("Page.getFrameTree", {}, current.sessionId); return current; } catch { this.pages.delete(key); }
    }
    const targetId = string((await connection.call("Target.createTarget", { url: "about:blank" })).targetId);
    const sessionId = string((await connection.call("Target.attachToTarget", { targetId, flatten: true })).sessionId);
    await connection.call("Page.enable", {}, sessionId);
    const page = { connection, targetId, sessionId }; this.pages.set(key, page); return page;
  }
  async run<T>(key: string, action: (page: BrowserPage) => Promise<T>): Promise<T> {
    const preceding = this.queues.get(key) ?? Promise.resolve();
    const next = preceding.catch(() => undefined).then(async () => action(await this.page(key)));
    this.queues.set(key, next);
    try { return await next; } finally { if (this.queues.get(key) === next) this.queues.delete(key); }
  }
  async release(key: string) {
    await this.queues.get(key)?.catch(() => undefined);
    await this.opening.get(key)?.catch(() => undefined);
    const page = this.pages.get(key);
    if (page) await page.connection.call("Target.closeTarget", { targetId: page.targetId }).catch(() => undefined);
    await this.connections.get(key)?.close();
    this.pages.delete(key); this.connections.delete(key);
  }
  async close() {
    await Promise.allSettled([...this.queues.values()]);
    await Promise.allSettled([...this.opening.values()]);
    await Promise.allSettled([...this.pages.values()].map((page) => page.connection.call("Target.closeTarget", { targetId: page.targetId })));
    await Promise.allSettled([...this.connections.values()].map((item) => item.close()));
    this.connections.clear(); this.pages.clear();
  }
}
export async function evaluate(page: BrowserPage, expression: string) {
  const result = await page.connection.call("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true }, page.sessionId);
  if (result.exceptionDetails) throw new Error("Browser DOM operation failed: " + JSON.stringify(result.exceptionDetails));
  return object(result.result).value;
}
export async function navigate(page: BrowserPage, url: string) {
  await page.connection.call("Page.setLifecycleEventsEnabled", { enabled: true }, page.sessionId);
  const loaded = new Set<string>();
  let wake: (() => void) | undefined;
  const unsubscribe = page.connection.onMessage((message) => {
    if (message.sessionId === page.sessionId && message.method === "Page.lifecycleEvent" && message.params?.name === "load") {
      loaded.add(string(message.params.loaderId)); wake?.();
    }
  });
  try {
    const result = await page.connection.call("Page.navigate", { url: navigationUrl(url) }, page.sessionId);
    if (result.errorText) throw new Error(String(result.errorText));
    if (!result.loaderId) return; // Same-document navigation has no new loader.
    const loaderId = string(result.loaderId);
    const deadline = Date.now() + 30_000;
    while (!loaded.has(loaderId)) {
      if (!page.connection.connected) throw new Error("Browser disconnected during navigation");
      if (Date.now() >= deadline) throw new Error("Navigation did not finish in 30 seconds; the browser may have navigated");
      const { promise, resolve } = Promise.withResolvers<void>();
      const timer = setTimeout(() => { wake = undefined; resolve(); }, 100);
      wake = () => { clearTimeout(timer); wake = undefined; resolve(); };
      await promise;
    }
  } finally { unsubscribe(); }
}
export async function inspect(page: BrowserPage) {
  return evaluate(page, `JSON.stringify({url:location.href,title:document.title,text:document.body?.innerText.slice(0,24000),elements:[...document.querySelectorAll('a,button,input,textarea,select,[role="button"]')].slice(0,200).map(e=>({tag:e.tagName,text:(e.innerText||e.getAttribute('aria-label')||'').slice(0,160),id:e.id,name:e.getAttribute('name'),type:e.getAttribute('type'),href:e.getAttribute('href')}))})`);
}
export async function click(page: BrowserPage, selector: string) {
  const point = object(await evaluate(page, `(()=>{const e=document.querySelector(${JSON.stringify(selector)});if(!e)throw Error('No element matches selector');e.scrollIntoView({block:'center'});const r=e.getBoundingClientRect();if(!r.width||!r.height)throw Error('Element is not visible');return{x:r.x+r.width/2,y:r.y+r.height/2}})()`));
  if (typeof point.x !== "number" || typeof point.y !== "number") throw new Error("Invalid click point");
  await page.connection.call("Input.dispatchMouseEvent", { type: "mousePressed", x: point.x, y: point.y, button: "left", clickCount: 1 }, page.sessionId);
  await page.connection.call("Input.dispatchMouseEvent", { type: "mouseReleased", x: point.x, y: point.y, button: "left", clickCount: 1 }, page.sessionId);
}
export async function type(page: BrowserPage, selector: string, text: string) {
  await evaluate(page, `(()=>{const e=document.querySelector(${JSON.stringify(selector)});if(!e||!('value' in e)||e.disabled||e.readOnly)throw Error('Expected editable input');e.focus();e.select?.()})()`);
  await page.connection.call("Input.insertText", { text }, page.sessionId);
}
export async function screenshot(page: BrowserPage) {
  const result = await page.connection.call("Page.captureScreenshot", { format: "png", captureBeyondViewport: true }, page.sessionId);
  return Buffer.from(string(result.data), "base64");
}
export async function pdf(page: BrowserPage) {
  const result = await page.connection.call("Page.printToPDF", { printBackground: true, preferCSSPageSize: true }, page.sessionId);
  return Buffer.from(string(result.data), "base64");
}
/** Fetch inside the authorized browser context; CDP streams bytes even across a remote bridge. */
export async function download<T>(page: BrowserPage, url: string, cwd: string, publish: (path: string) => Promise<T>) {
  const tree = object((await page.connection.call("Page.getFrameTree", {}, page.sessionId)).frameTree);
  const frameId = string(object(tree.frame).id);
  const resource = object((await page.connection.call("Network.loadNetworkResource", { frameId, url: navigationUrl(url), options: { disableCache: false, includeCredentials: true } }, page.sessionId)).resource);
  if (!resource.success || !resource.stream) throw new Error(`Browser download failed (HTTP ${resource.httpStatusCode ?? "unknown"})`);
  const handle = string(resource.stream);
  let directory: string | undefined;
  try {
    await mkdir(cwd, { recursive: true });
    directory = await mkdtemp(join(cwd, ".fleet-browser-download-"));
    const path = join(directory, "download");
    const file = await open(path, "wx", 0o600);
    try {
      let size = 0;
      while (true) {
        const chunk = await page.connection.call("IO.read", { handle, size: 65536 }, page.sessionId);
        const bytes = Buffer.from(string(chunk.data), chunk.base64Encoded ? "base64" : "utf8");
        size += bytes.length; if (size > 128 * 1024 * 1024) throw new Error("Download exceeds 128 MiB limit");
        let offset = 0;
        while (offset < bytes.length) {
          const { bytesWritten } = await file.write(bytes, offset, bytes.length - offset);
          if (!bytesWritten) throw new Error("Download file write made no progress");
          offset += bytesWritten;
        }
        if (chunk.eof) break;
      }
      await file.close(); return await publish(path);
    } finally { await file.close().catch(() => undefined); }
  } finally {
    await page.connection.call("IO.close", { handle }, page.sessionId).catch(() => undefined);
    if (directory) await rm(directory, { recursive: true, force: true });
  }
}
