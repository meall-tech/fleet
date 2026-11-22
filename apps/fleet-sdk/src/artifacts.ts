// Artifact identifiers are references, never paths or authorization capabilities.
export type ArtifactMetadata = {
  version: 1;
  id: string;
  sessionId: string;
  agentId: number;
  name: string;
  mimeType: string;
  size: number;
  sha256: string;
  createdAt: number;
  presentation: "image" | "video" | "audio" | "pdf" | "text" | "download";
  width?: number;
  height?: number;
};

export interface ArtifactPublishedData {
  version: 1;
  artifact: ArtifactMetadata;
  text?: string;
}

export interface OpenArtifactOptions {
  signal?: AbortSignal;
  /** A single HTTP byte range, for example `bytes=0-1023` or `bytes=-1024`. */
  range?: string;
  ifRange?: string;
  download?: boolean;
  method?: "GET" | "HEAD";
}

export const isArtifactId = (id: string): boolean => /^[a-f0-9]{32}$/.test(id);
export function artifactUri(id: string): string {
  if (!isArtifactId(id)) throw new Error("Invalid artifact id");
  return `fleet-artifact:${id}`;
}

/** Only the canonical opaque reference is accepted; no URLs, query strings or paths. */
export function parseArtifactUri(uri: string): string | undefined {
  const match = /^fleet-artifact:([a-f0-9]{32})$/.exec(uri);
  return match?.[1];
}

const passiveMimeTypes: Record<ArtifactMetadata["presentation"], readonly string[]> = {
  image: ["image/png", "image/jpeg", "image/gif", "image/webp"],
  video: ["video/mp4", "video/webm", "video/ogg"],
  audio: ["audio/mp4", "audio/ogg", "audio/wav", "audio/mpeg", "audio/flac"],
  pdf: ["application/pdf"],
  text: ["text/plain; charset=utf-8"],
  download: ["application/octet-stream"],
};

export function isArtifactMetadata(value: unknown): value is ArtifactMetadata {
  if (!value || typeof value !== "object") return false;
  const a = value as ArtifactMetadata;
  return a.version === 1 && typeof a.id === "string" && isArtifactId(a.id)
    && typeof a.sessionId === "string" && a.sessionId.length > 0
    && Number.isSafeInteger(a.agentId) && a.agentId > 0
    && typeof a.name === "string" && a.name.length > 0 && !/[\u0000-\u001f\u007f/\\]/.test(a.name)
    && typeof a.mimeType === "string" && !/[\r\n]/.test(a.mimeType)
    && Number.isSafeInteger(a.size) && a.size >= 0 && typeof a.sha256 === "string" && /^[a-f0-9]{64}$/.test(a.sha256)
    && Number.isSafeInteger(a.createdAt) && a.createdAt >= 0
    && Object.hasOwn(passiveMimeTypes, a.presentation) && passiveMimeTypes[a.presentation].includes(a.mimeType)
    && (a.width === undefined || Number.isSafeInteger(a.width) && a.width > 0)
    && (a.height === undefined || Number.isSafeInteger(a.height) && a.height > 0);
}
