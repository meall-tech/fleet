import type { NextFunction, Request, Response, Router } from "express";
import { pipeline } from "node:stream/promises";
import type { Harness } from "@earendil-works/pi-durable";
import type { Context } from "@earendil-works/chord/context";
import type { ArtifactMetadata } from "../../fleet-sdk/src/artifacts.js";
import type { ArtifactStore } from "./artifacts.js";

export interface ArtifactRouteContext {
  store: ArtifactStore;
  harness: Harness;
  sessionId: string;
  agentId: number;
  context: Context;
}
export interface ArtifactRouteAdapter {
  /** Resolve the effective session/conversation using the authenticated parent router. */
  resolve(req: Request, res: Response): ArtifactRouteContext | Promise<ArtifactRouteContext>;
}

/** A single satisfiable range only; multipart ranges are deliberately unsupported. */
export function artifactRange(value: string, size: number): { start: number; end: number } | undefined {
  const match = /^bytes=(\d*)-(\d*)$/.exec(value.trim());
  if (!match || !size || (!match[1] && !match[2])) return undefined;
  if (!match[1]) {
    const suffix = Number(match[2]);
    if (!Number.isSafeInteger(suffix) || suffix <= 0) return undefined;
    return { start: Math.max(0, size - suffix), end: size - 1 };
  }
  const start = Number(match[1]);
  const end = match[2] ? Number(match[2]) : size - 1;
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start >= size || end < start) return undefined;
  return { start, end: Math.min(end, size - 1) };
}
function disposition(artifact: ArtifactMetadata, download: boolean): string {
  const fallback = artifact.name.replace(/[^\x20-\x7e]|["\\]/g, "_");
  const encoded = encodeURIComponent(artifact.name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  return `${download || artifact.presentation === "download" ? "attachment" : "inline"}; filename="${fallback}"; filename*=UTF-8''${encoded}`;
}
function headers(res: Response, artifact: ArtifactMetadata, download: boolean) {
  // Chromium's native PDF renderer needs its own scripts. Do not grant
  // same-origin access, forms, popups or top navigation. Other content retains
  // the fully non-scripted sandbox, including explicit downloads.
  const sandbox = !download && artifact.presentation === "pdf" && artifact.mimeType === "application/pdf"
    ? "sandbox allow-scripts" : "sandbox";
  res.set({
    "Content-Type": artifact.mimeType,
    "Content-Disposition": disposition(artifact, download),
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": `default-src 'none'; ${sandbox}; frame-ancestors 'self'`,
    "Cross-Origin-Resource-Policy": "same-origin",
    "Referrer-Policy": "no-referrer",
    "Cache-Control": "private, max-age=31536000, immutable",
    "Accept-Ranges": "bytes",
    ETag: `"sha256-${artifact.sha256}"`,
    "Last-Modified": new Date(artifact.createdAt).toUTCString(),
  });
}

/** Mount on the authenticated v1 router, after its session/agent parameter resolvers. */
export function mountArtifactRoutes(router: Router, adapter: ArtifactRouteAdapter): void {
  const base = "/sessions/:s/agents/:a/artifacts/:id";
  const wrap = (handler: (req: Request, res: Response) => Promise<void>) =>
    (req: Request, res: Response, next: NextFunction) => { void handler(req, res).catch(next); };
  router.get(base, wrap(async (req, res) => {
    const target = await adapter.resolve(req, res);
    const artifact = await target.store.metadata(target.harness, target.sessionId, target.agentId, String(req.params.id), target.context);
    res.set("Cache-Control", "private, no-store").json(artifact);
  }));
  // Express serves HEAD through GET too; one handler keeps their headers identical.
  router.get(`${base}/content`, wrap(async (req, res) => {
    const target = await adapter.resolve(req, res);
    const artifact = await target.store.metadata(target.harness, target.sessionId, target.agentId, String(req.params.id), target.context);
    const etag = `"sha256-${artifact.sha256}"`;
    const ifRange = req.get("if-range");
    const date = ifRange ? Date.parse(ifRange) : NaN;
    const useRange = !ifRange || ifRange === etag || (!ifRange.startsWith('"') && !ifRange.startsWith("W/")
      && Number.isFinite(date) && Math.floor(artifact.createdAt / 1000) * 1000 <= date);
    const requested = useRange ? req.get("range") : undefined;
    const range = requested ? artifactRange(requested, artifact.size) : undefined;
    // Open before sending success headers so missing/corrupt blobs fail normally.
    const stream = await target.store.open(artifact, range);
    headers(res, artifact, req.query.download === "1");
    if (requested && !range) {
      stream.destroy();
      res.status(416).set({ "Content-Range": `bytes */${artifact.size}`, "Content-Length": "0" }).end();
      return;
    }
    if (range) res.status(206).set("Content-Range", `bytes ${range.start}-${range.end}/${artifact.size}`);
    res.set("Content-Length", String(range ? range.end - range.start + 1 : artifact.size));
    if (req.method === "HEAD") { stream.destroy(); res.end(); return; }
    const cancel = () => { stream.destroy(); };
    res.once("close", cancel);
    try { await pipeline(stream, res); }
    catch (error) { if (!res.destroyed) throw error; }
    finally { res.off("close", cancel); }
  }));
}
