// Static serving for the Web UI hub.
//
// Checkout mode (unchanged behavior): express.static over
// apps/fleet-web-fe/dist plus an index.html fallback route, exactly as before
// issue #175's binary distribution.
//
// Single-binary mode: the frontend dist was embedded into the compiled
// executable with `bun build --compile --asset=<dist>` (see
// apps/fleet-backend/scripts/build-fleet-bun.mjs). Assets are then served
// in-memory from Bun.embeddedFiles — no filesystem copy, no node_modules, and
// the hub runs from the binary's installed location (FLEET_HOME data dirs).
import type { Express } from "express";
import express from "express";
import { createHash } from "node:crypto";
import { resolve } from "node:path";

export interface EmbeddedAsset {
  /** Path inside the frontend dist, e.g. "assets/app.1234.css". */
  name: string;
  data: Buffer;
}

/** Extension -> Content-Type for the asset kinds vite emits. */
export function contentTypeFor(name: string): string | undefined {
  const ext = name.slice(name.lastIndexOf(".") + 1).toLowerCase();
  if (ext === name.toLowerCase()) return undefined; // no extension
  const types: Record<string, string> = {
    html: "text/html; charset=utf-8",
    js: "text/javascript; charset=utf-8",
    mjs: "text/javascript; charset=utf-8",
    css: "text/css; charset=utf-8",
    json: "application/json; charset=utf-8",
    map: "application/json; charset=utf-8",
    webmanifest: "application/manifest+json",
    txt: "text/plain; charset=utf-8",
    xml: "application/xml; charset=utf-8",
    svg: "image/svg+xml",
    png: "image/png",
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    gif: "image/gif",
    webp: "image/webp",
    ico: "image/x-icon",
    woff: "font/woff",
    woff2: "font/woff2",
    ttf: "font/ttf",
  };
  return types[ext];
}

/** Minimal shape of Bun.embeddedFiles entries (a File/Blob with the embedded name). */
export interface EmbeddedBlob {
  name: string;
  arrayBuffer(): Promise<ArrayBuffer>;
}

/**
 * Collect the embedded frontend files from a compiled Bun binary.
 * Accept only the frontend's apps/fleet-web-fe/dist/ namespace or the legacy
 * root dist/ namespace. Other embedded deployment sources are not web assets.
 * Returns undefined outside a compiled binary (checkout mode keeps express.static).
 */
export function embeddedWebAssets(
  embeddedFiles?: readonly EmbeddedBlob[],
): Map<string, Promise<Buffer>> | undefined {
  if (!embeddedFiles?.length) return undefined;
  const assets = new Map<string, Promise<Buffer>>();
  for (const blob of embeddedFiles) {
    // Other embedded trees contain their own dist/index.html (notably Tuxee).
    // Never flatten those into the frontend namespace or expose tooling sources.
    const marker = "apps/fleet-web-fe/dist/";
    const i = blob.name.lastIndexOf(marker);
    const name = i >= 0 ? blob.name.slice(i + marker.length)
      : blob.name.startsWith("dist/") ? blob.name.slice(5) : undefined;
    if (!name || name.endsWith("/")) continue;
    assets.set(name, blob.arrayBuffer().then((ab) => Buffer.from(ab)));
  }
  return assets;
}

/** Strong etag for embedded assets (they are build-outputs, immutable per build). */
export function etagFor(data: Buffer): string {
  return `"${createHash("sha256").update(data).digest("hex").slice(0, 24)}"`;
}

export interface EmbeddedFilesHost {
  embeddedFiles?: readonly EmbeddedBlob[];
}

/** The Bun global in a compiled binary; undefined under node/tsx. */
export function bunEmbeddedFiles(): readonly EmbeddedBlob[] | undefined {
  const bun = (globalThis as { Bun?: EmbeddedFilesHost }).Bun;
  return bun?.embeddedFiles;
}

/**
 * Mount static serving on the hub app. In checkout mode this is byte-for-byte
 * the pre-#175 behavior (express.static(dist) + index.html fallback); in a
 * compiled binary the dist was embedded and is served from memory.
 */
export async function mountStaticWeb(
  app: Express,
  distDir: string,
  embeddedFiles?: readonly EmbeddedBlob[],
): Promise<"disk" | "embedded"> {
  const assets = embeddedWebAssets(embeddedFiles ?? bunEmbeddedFiles());
  if (!assets) {
    app.use(express.static(resolve(distDir)));
    app.get("/{*path}", (_req, res) => res.sendFile(resolve(distDir, "index.html")));
    return "disk";
  }

  // Resolve buffers once at boot: the dist is a few MiB, loaded per process.
  const resolved = new Map<string, { data: Buffer; etag: string; type: string }>();
  for (const [name, pending] of assets) {
    const data = await pending;
    resolved.set(name, {
      data,
      etag: etagFor(data),
      type: contentTypeFor(name) ?? "application/octet-stream",
    });
  }

  const serve = (name: string, res: express.Response): boolean => {
    const asset = resolved.get(name);
    if (!asset) return false;
    res.set("content-type", asset.type);
    res.set("etag", asset.etag);
    // vite emits content-hashed filenames under assets/; they never change.
    if (name.startsWith("assets/")) res.set("cache-control", "public, max-age=31536000, immutable");
    else res.set("cache-control", "no-cache");
    res.send(asset.data);
    return true;
  };

  app.use((req, res, next) => {
    if (req.method !== "GET" && req.method !== "HEAD") return next();
    let name: string;
    try {
      name = decodeURIComponent(new URL(req.url, "http://hub").pathname);
    } catch {
      return next();
    }
    name = name.replace(/^\/+/, "").replace(/\/+$/, "");
    if (name.includes("..")) return next();
    if (serve(name, res)) return;
    if (serve(`${name}/index.html`, res)) return;
    next();
  });
  // SPA fallback, same semantics as the checkout-mode index.html route.
  app.get("/{*path}", (_req, res) => serve("index.html", res) || res.sendStatus(404));
  return "embedded";
}
