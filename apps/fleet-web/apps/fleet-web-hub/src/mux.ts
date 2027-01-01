// One SSE connection per browser tab. The tab names the streams it wants (subscription keys);
// the hub opens one authenticated upstream per key and tags every frame with its key.
//   network                                  registry + live status of every device
//   <device>/device[?docs=a,b]               device stream
//   <device>/session/<sessionId>             session stream
//   <device>/agent/<sessionId>/<agentId>[?docs=a,b]
import { randomUUID } from "node:crypto";
import type { Request, Response } from "express";
import { DpiClient } from "../../../../fleet-sdk/src/client.js";
import { DpiError } from "../../../../fleet-sdk/src/errors.js";
import type { MuxFrame } from "../../../../fleet-sdk/src/api.js";
import type { NetworkRegistry } from "../../../../fleet-sdk/src/node/registry.js";
import type { DeviceMonitor } from "./monitor.js";
import { PRESENCE_TTL_MS, type TabPresence } from "./push-presence.js";
import { parseConversationKey } from "./push-detect.js";

interface BrowserStream {
  send(frame: MuxFrame): void;
  upstreams: Map<string, AbortController>;
  /** Reported by the tab for push suppression; absent until the first report. */
  presence: TabPresence;
  /** Hub clock of the last presence report; stale presence fails open. */
  lastSeen: number;
}

const KEY =
  /^([a-z0-9][a-z0-9-]{0,31})\/(device|session|agent)(?:\/([^/?]+))?(?:\/([^/?]+))?(?:\?docs=([a-z0-9.,-]*))?$/;

export function parseSubKey(key: string) {
  const m = key.match(KEY);
  if (!m) throw Error(`Invalid subscription key: ${key}`);
  const [, deviceId, scope, a, b, docs] = m;
  const q = docs ? `?docs=${docs}` : "";
  const enc = encodeURIComponent;
  if (scope === "device") return { key, deviceId, path: `/v1/events${q}` };
  if (scope === "session" && a && !b)
    return { key, deviceId, path: `/v1/sessions/${enc(decodeURIComponent(a))}/events` };
  if (scope === "agent" && a && b)
    return {
      key,
      deviceId,
      path: `/v1/sessions/${enc(decodeURIComponent(a))}/agents/${enc(decodeURIComponent(b))}/events${q}`,
    };
  throw Error(`Invalid subscription key: ${key}`);
}

/** #101: an install id is the subscription id the FE derives (sha256(endpoint),
 * first 32 lowercase hex characters). */
const INSTALL_ID_RE = /^[0-9a-f]{32}$/;

/** `{ installId }` only when the tab reported one; otherwise an empty spread. */
const withInstallId = (installId?: string) => (installId ? { installId } : {});

/** Validate and read a tab's presence report. Unknown fields are ignored; a
 * `viewing` key must parse as a conversation key. #99: the suppression basis
 * is focus (`focused`, from `document.hasFocus()`); the legacy `visible`
 * field is still accepted and mapped onto `focused` for old clients. It can
 * be dropped once every installed PWA build has refreshed past this change —
 * anonymous presence never suppresses, so keeping it is harmless. */
export function readPresence(body: unknown): TabPresence {
  const p = (body ?? {}) as {
    visible?: unknown;
    focused?: unknown;
    viewing?: unknown;
    installId?: unknown;
  };
  const focused = p.focused === undefined ? p.visible : p.focused;
  // #101: an optional install id (the tab's push subscription id). A missing
  // id means a legacy/anonymous tab, which never suppresses anything.
  let installId: string | undefined;
  if (p.installId !== undefined && p.installId !== null) {
    if (typeof p.installId !== "string" || !INSTALL_ID_RE.test(p.installId))
      throw Object.assign(Error("installId must be 32 lowercase hex characters"), {
        status: 400,
      });
    installId = p.installId;
  }
  if (focused === undefined && p.viewing === undefined) return { focused: false, ...withInstallId(installId) };
  if (typeof focused !== "boolean")
    throw Object.assign(Error("focused must be a boolean"), { status: 400 });
  if (p.viewing === undefined || p.viewing === null) return { focused, ...withInstallId(installId) };
  if (typeof p.viewing !== "string")
    throw Object.assign(Error("viewing must be a conversation key"), { status: 400 });
  try {
    parseConversationKey(p.viewing);
  } catch {
    throw Object.assign(Error("viewing must be a conversation key"), { status: 400 });
  }
  return { focused, viewing: p.viewing, ...withInstallId(installId) };
}

/**
 * #162(b): the browser stream must not die over one oversized frame. When the buffered output exceeds this cap the
 * offending frame is skipped and a small `resync` marker is sent for its subscription key; the tab re-subscribes and
 * converges from a fresh snapshot while the stream and mux stay alive. `res.end()` is reserved for unrecoverable
 * transport failure, not a big frame. (Backend snapshot bounding, #162(a), keeps frames far below this in practice.)
 */
export const HUB_WRITE_CAP = 4_000_000;

/** The outgoing-frame path of one browser stream, extracted from `StreamMux.open` for unit testing. */
export function createFrameSink(res: { readonly writableLength: number; write: (chunk: string) => unknown }) {
  const resyncing = new Set<string>();
  return {
    get resyncing() {
      return resyncing.size > 0;
    },
    send(frame: MuxFrame) {
      if (res.writableLength > HUB_WRITE_CAP) {
        if (!resyncing.has(frame.sub)) {
          resyncing.add(frame.sub);
          // The marker is the whole point of skipping: write it even while over the cap (it is tiny).
          res.write(`data: ${JSON.stringify({ sub: frame.sub, frame: { type: "resync", reason: "frame skipped: hub output buffer over its cap; re-subscribing to resync" } })}\n\n`);
        }
        return;
      }
      resyncing.clear();
      res.write(`data: ${JSON.stringify(frame)}\n\n`);
    },
  };
}

const sleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    if (signal.aborted) return resolve();
    const timer = setTimeout(resolve, ms);
    signal.addEventListener("abort", () => (clearTimeout(timer), resolve()), { once: true });
  });

export class StreamMux {
  private streams = new Map<string, BrowserStream>();

  constructor(
    private readonly registry: NetworkRegistry,
    private readonly monitor: DeviceMonitor,
  ) {}

  get size() {
    return this.streams.size;
  }

  open(_req: Request, res: Response) {
    const streamId = randomUUID();
    const now = Date.now();
    res.status(200).set({
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-cache, no-transform",
      connection: "keep-alive",
      "x-accel-buffering": "no",
    });
    res.flushHeaders();
    let closed = false;
    const sink = createFrameSink(res);
    const stream: BrowserStream = {
      upstreams: new Map(),
      presence: { focused: false },
      lastSeen: now,
      send: (frame) => {
        if (closed) return;
        sink.send(frame);
      },
    };
    this.streams.set(streamId, stream);
    stream.send({ sub: "hello", frame: { type: "stream", streamId } });
    const pushNetwork = () =>
      stream.send({ sub: "network", frame: { type: "network", devices: this.monitor.network() } });
    pushNetwork();
    const off = this.monitor.onChange(pushNetwork);
    const ping = setInterval(() => !closed && res.write(": ping\n\n"), 15_000);
    res.on("close", () => {
      closed = true;
      clearInterval(ping);
      off();
      for (const ctl of stream.upstreams.values()) ctl.abort();
      this.streams.delete(streamId);
    });
  }

  /** Presence reported by every connected tab, for push suppression. A
   * presence not refreshed within the TTL is dropped (fails open to push) so
   * a backgrounded tab cannot suppress forever (#99). Entries carry the
   * tab's install id when it reported one (#101). */
  presences(now: number = Date.now()): TabPresence[] {
    return [...this.streams.values()]
      .filter((stream) => now - stream.lastSeen <= PRESENCE_TTL_MS)
      .map((stream) => stream.presence);
  }

  /** Lightweight presence heartbeat: refresh the freshness window without
   * touching the subscription set (#99; 12 s cadence from the tab, 25 s TTL,
   * #103). Also serves the sendBeacon unload fallback (#103): the tab POSTs
   * the same focused:false report to /api/stream/:id/presence. */
  heartbeat(streamId: string, body: unknown) {
    const stream = this.streams.get(streamId);
    if (!stream) throw Object.assign(Error("Stream closed; reconnect"), { status: 404 });
    stream.presence = readPresence(body);
    stream.lastSeen = Date.now();
    return { ok: true };
  }

  /** Replace a tab's subscription set and presence: open new upstreams, close dropped ones. */
  subscribe(streamId: string, body: unknown) {
    const stream = this.streams.get(streamId);
    if (!stream) throw Object.assign(Error("Stream closed; reconnect"), { status: 404 });
    const keys = (body as { subs?: unknown } | undefined)?.subs;
    if (!Array.isArray(keys) || keys.some((k) => typeof k !== "string") || keys.length > 20)
      throw Object.assign(Error("subs must be a list of up to 20 keys"), { status: 400 });
    stream.presence = readPresence(body);
    stream.lastSeen = Date.now();
    const wanted = new Map(
      (keys as string[]).filter((k) => k !== "network").map((k) => [k, parseSubKey(k)]),
    );
    for (const [key, ctl] of stream.upstreams)
      if (!wanted.has(key)) {
        ctl.abort();
        stream.upstreams.delete(key);
      }
    for (const [key, sub] of wanted)
      if (!stream.upstreams.has(key)) {
        if (!this.registry.get(sub.deviceId))
          throw Object.assign(Error(`No device ${sub.deviceId}`), { status: 404 });
        const ctl = new AbortController();
        stream.upstreams.set(key, ctl);
        void this.follow(stream, sub, ctl.signal);
      }
    return { subs: ["network", ...wanted.keys()] };
  }

  private async follow(
    stream: BrowserStream,
    sub: ReturnType<typeof parseSubKey>,
    signal: AbortSignal,
  ) {
    let backoff = 1_000;
    while (!signal.aborted) {
      await this.monitor.whenOnline(sub.deviceId, signal);
      if (signal.aborted) return;
      const device = this.registry.get(sub.deviceId);
      if (!device?.token) return;
      try {
        for await (const frame of new DpiClient(device.url, device.token).stream(
          sub.path,
          signal,
        )) {
          stream.send({ sub: sub.key, frame });
          if (frame.type === "hello") backoff = 1_000;
        }
        if (signal.aborted) return;
        stream.send({ sub: sub.key, frame: { type: "disconnected", reason: "Stream ended" } });
      } catch (e) {
        if (signal.aborted) return;
        const err =
          e instanceof DpiError ? e : new DpiError("offline", String((e as Error)?.message ?? e));
        if (err.code === "not_found" || err.code === "invalid" || err.code === "ambiguous") {
          stream.send({
            sub: sub.key,
            frame: { type: "fault", error: { code: err.code, message: err.message } },
          });
          return;
        }
        stream.send({ sub: sub.key, frame: { type: "disconnected", reason: err.message } });
      }
      await sleep(backoff, signal);
      backoff = Math.min(backoff * 2, 15_000);
    }
  }
}
