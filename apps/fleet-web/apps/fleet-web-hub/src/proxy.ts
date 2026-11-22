// REST and binary proxy. SSE remains on the separate browser mux connection.
import type { RequestHandler } from "express";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream } from "node:stream/web";
import type { NetworkRegistry } from "../../../../fleet-sdk/src/node/registry.js";
import type { DeviceMonitor } from "./monitor.js";

const err = (code: string, message: string) => ({ error: { code, message } });
const requestHeaders = ["idempotency-key", "range", "if-range", "if-none-match", "if-modified-since", "if-match", "if-unmodified-since"];
const responseHeaders = ["content-type", "content-length", "content-disposition", "content-range", "accept-ranges", "etag", "cache-control", "last-modified", "expires", "content-security-policy", "content-security-policy-report-only", "x-content-type-options", "referrer-policy", "cross-origin-resource-policy", "cross-origin-opener-policy", "cross-origin-embedder-policy", "permissions-policy", "x-frame-options", "vary"];

export function proxy(registry: NetworkRegistry, monitor: DeviceMonitor): RequestHandler {
  return async (req, res) => {
    const id = String(req.params.id);
    const device = registry.get(id);
    if (!device) return void res.status(404).json(err("not_found", `No device ${id}`));
    const live = monitor.state(id);
    if (live?.status !== "online" || !device.token)
      return void res.status(503).json(err("unavailable", `${device.name} is ${live?.status ?? "checking"}${live?.error ? `: ${live.error}` : ""}`));
    const prefix = `/api/devices/${encodeURIComponent(id)}`;
    const path = req.originalUrl.startsWith(prefix) ? req.originalUrl.slice(prefix.length) : req.originalUrl;
    if (/\/events(\?|$)/.test(path))
      return void res.status(400).json(err("invalid", "Streams are served by /api/stream"));
    const hasBody = !["GET", "HEAD", "DELETE"].includes(req.method);
    const closed = new AbortController();
    const abort = () => closed.abort();
    req.once("aborted", abort);
    res.once("close", abort);
    try {
      const headers: Record<string, string> = {
        authorization: `Bearer ${device.token}`,
        "x-fleet-token": device.token,
        // Fetch decodes compressed bodies. Ask for identity so byte ranges and lengths stay exact.
        "accept-encoding": "identity",
        ...(hasBody ? { "content-type": "application/json" } : {}),
      };
      for (const name of requestHeaders) {
        const value = req.get(name);
        if (value !== undefined) headers[name] = value;
      }
      const upstream = await fetch(device.url + path, {
        method: req.method, headers,
        body: hasBody ? JSON.stringify(req.body ?? {}) : undefined,
        signal: closed.signal,
        // Never forward credentials through an upstream redirect or expose its Location URL.
        redirect: "manual",
      });
      res.status(upstream.status);
      for (const name of responseHeaders) {
        const value = upstream.headers.get(name);
        if (value !== null && !(name === "content-length" && upstream.headers.has("content-encoding"))) res.setHeader(name, value);
      }
      if (req.method === "HEAD" || !upstream.body) {
        await upstream.body?.cancel();
        res.end();
      } else {
        // pipeline applies backpressure and destroys both sides on disconnect/failure.
        await pipeline(Readable.fromWeb(upstream.body as ReadableStream<Uint8Array>), res, { signal: closed.signal });
      }
    } catch (e) {
      if (closed.signal.aborted) return;
      monitor.check(id);
      if (res.headersSent || res.destroyed) res.destroy(e as Error);
      else res.status(502).json(err("offline", `${device.name} did not answer: ${(e as Error).message}`));
    } finally {
      req.off("aborted", abort);
      res.off("close", abort);
    }
  };
}
