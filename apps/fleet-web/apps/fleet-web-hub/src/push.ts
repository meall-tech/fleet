// Hub push service (#95): payload building, the web-push sender, and the
// authenticated subscription endpoints. The hub is the single authenticated
// aggregation point, so pushes for completed turns, durable-job completions
// and operator-input-pending originate here; device backends are untouched.
import { timingSafeEqual } from "node:crypto";
import type { Request, Response, RequestHandler, Express } from "express";
import * as webpushModule from "web-push";
// CJS interop: on newer Node ESM loaders the package's functions live under
// `.default`; resolve once so `webpush.setVapidDetails` is always a function.
const webpush =
  typeof (webpushModule as { setVapidDetails?: unknown }).setVapidDetails === "function"
    ? webpushModule
    : ((webpushModule as unknown as { default?: typeof webpushModule }).default ??
      webpushModule);
import type { PushEvent } from "./push-detect.js";
import {
  type PushSubscriptionMode,
  type PushSubscriptionRecord,
  type SubscriptionStore,
  type ThreadAction,
} from "./push-subscriptions.js";
import { parseConversationKey } from "./push-detect.js";
import type { VapidKeys } from "./push-vapid.js";
export type { VapidKeys };

export interface PushNotification {
  title: string;
  body: string;
  /** Collapses per conversation, matching the browser's replyKey semantics. */
  tag: string;
  url: string;
  data: { deviceId: string; sessionId: string; agentId: number; kind: PushEvent["kind"] };
}

/** The wire payload handed to the service worker's push handler. */
export function buildNotification(event: PushEvent): PushNotification {
  const title =
    event.kind === "turn"
      ? `${event.title || "Agent"} finished`
      : event.kind === "input"
        ? `Waiting for you: ${event.title || "agent"}`
        : `Job ${event.title || "run"} finished`;
  const body =
    event.kind === "input"
      ? (event.detail ?? "Operator input is required.")
      : (event.detail ?? "The reply is ready to read.");
  const url = "/";
  return {
    title: title.slice(0, 160),
    body: body.slice(0, 240),
    tag: event.key,
    url,
    data: {
      deviceId: event.deviceId,
      sessionId: event.sessionId,
      agentId: event.agentId,
      kind: event.kind,
    },
  };
}

export const PUSH_TTL = 60 * 60; // one hour: a personal deployment, not a marketing channel

/** One web-push delivery. Dead endpoints (410/404) are reported for pruning. */
export async function sendWebPush(
  keys: VapidKeys,
  subscription: { endpoint: string; keys: { p256dh: string; auth: string } },
  notification: PushNotification,
): Promise<{ delivered: boolean; dead?: true }> {
  webpush.setVapidDetails(SUBJECT, keys.publicKey, keys.privateKey);
  try {
    await webpush.sendNotification(
      { endpoint: subscription.endpoint, keys: subscription.keys },
      JSON.stringify(notification),
      { TTL: PUSH_TTL, urgency: "normal" },
    );
    return { delivered: true };
  } catch (e) {
    const statusCode = (e as { statusCode?: number }).statusCode;
    if (statusCode === 404 || statusCode === 410) return { delivered: false, dead: true };
    return { delivered: false };
  }
}

const SUBJECT = process.env.FLEET_VAPID_SUBJECT ?? "mailto:operator@fleet.local";

const err = (status: number, message: string) => Object.assign(Error(message), { status });

/**
 * Dual authorization (#97). The subscription endpoints accept either the
 * admin operator key via the existing loopback-only `operatorAuthorize`
 * handler (unchanged local pairing behavior) or the scoped push-registration
 * token as Bearer. The token path intentionally has no loopback or Host
 * restriction beyond the app-wide guard (421 unknown Host, 403 cross-origin):
 * remote browsers are the primary push use case, and the token authorizes
 * nothing but these endpoints. Security note: any LAN peer that can reach the
 * hub could fetch the token and self-subscribe, so it learns that work
 * finished (turn pushes carry no reply text, but job-failure detail lines may
 * be visible). This matches the hub's no-login/LAN-trust model; a stricter
 * pairing-code flow is a possible follow-up (#97).
 */
export function pushAuthorize(
  operatorAuthorize: RequestHandler,
  registrationToken: string,
): RequestHandler {
  return (req, res, next) => {
    const credential = req.get("authorization") ?? "";
    if (credential.startsWith("Bearer ")) {
      const token = credential.slice(7);
      if (
        /^[a-f0-9]{64}$/.test(token) &&
        token.length === registrationToken.length &&
        timingSafeEqual(Buffer.from(token), Buffer.from(registrationToken))
      )
        return next();
    }
    // Not the scoped token: fall through to the loopback-only operator check.
    return operatorAuthorize(req, res, next);
  };
}

/**
 * Subscription endpoints. They accept the dual credential above on top of the
 * existing host/origin guard: single-operator deployment, no #38 identities.
 * `/api/notifications/register-token` hands the scoped token to any
 * guard-passing request so remote installs can subscribe (#97).
 */
export function mountPush(
  app: Express,
  deps: {
    keys: VapidKeys;
    store: SubscriptionStore;
    authorize: RequestHandler;
    /** Scoped push-registration token from loadPushRegistrationToken (#97). */
    registrationToken: string;
  },
): void {
  const authorize = pushAuthorize(deps.authorize, deps.registrationToken);
  // Feature detection for the settings surface; the public key is public.
  app.get("/api/notifications/feature", (_req: Request, res: Response) =>
    res.json({ available: true, publicKey: deps.keys.publicKey }),
  );
  app.get("/api/notifications/vapid", (_req: Request, res: Response) =>
    res.json({ publicKey: deps.keys.publicKey }),
  );
  // Scoped registration credential for remote browser installs (#97). No
  // loopback/operator-key gate: the app-wide guard still rejects unknown
  // hosts (421) and cross-origin origins (403).
  app.get("/api/notifications/register-token", (_req: Request, res: Response) =>
    res.json({ token: deps.registrationToken }),
  );

  const validSubscription = (body: unknown) => {
    const record = (body ?? {}) as Record<string, unknown>;
    const keys = (record.keys ?? {}) as Record<string, unknown>;
    const endpoint = typeof record.endpoint === "string" ? record.endpoint : undefined;
    if (
      !endpoint ||
      !/^https:\/\/[^\s/]+/.test(endpoint) ||
      typeof keys.p256dh !== "string" ||
      !keys.p256dh ||
      typeof keys.auth !== "string" ||
      !keys.auth
    )
      throw err(400, "A valid push endpoint and p256dh/auth keys are required.");
    return {
      endpoint,
      keys: { p256dh: keys.p256dh, auth: keys.auth },
      ...(typeof record.deviceId === "string" && record.deviceId
        ? { deviceId: record.deviceId }
        : {}),
    };
  };

  app.post("/api/notifications/subscriptions", authorize, (req: Request, res: Response) => {
    const record = deps.store.upsert(validSubscription(req.body));
    res.json({ ok: true, id: record.id });
  });
  app.delete(
    "/api/notifications/subscriptions/:id",
    authorize,
    (req: Request, res: Response) => {
      if (!deps.store.delete(String(req.params.id))) throw err(404, "No such subscription");
      res.json({ ok: true });
    },
  );

  // ------------------------------------------------------------------ per-thread control (#99)

  const keyOf = (body: unknown): string => {
    const key = (body as { key?: unknown } | null)?.key;
    if (typeof key !== "string") throw err(400, "A conversation key is required.");
    try {
      parseConversationKey(key);
    } catch {
      throw err(400, "A valid conversation key is required.");
    }
    return key;
  };

  /** This install's per-thread push state (no secrets beyond the endpoint). */
  const publicRecord = (record: PushSubscriptionRecord) => ({
    id: record.id,
    mode: record.mode,
    threads: record.threads,
    muted: record.muted,
    autoSubscribe: record.autoSubscribe,
    deviceId: record.deviceId,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  });

  app.get(
    "/api/notifications/subscriptions/:id/state",
    authorize,
    (req: Request, res: Response) => {
      const record = deps.store.get(String(req.params.id));
      if (!record) throw err(404, "No such subscription");
      res.json(publicRecord(record));
    },
  );

  app.put(
    "/api/notifications/subscriptions/:id/mode",
    authorize,
    (req: Request, res: Response) => {
      const mode = (req.body as { mode?: unknown } | null)?.mode;
      if (mode !== "all" && mode !== "selected") throw err(400, "mode must be 'all' or 'selected'.");
      const record = deps.store.setMode(String(req.params.id), mode as PushSubscriptionMode);
      if (!record) throw err(404, "No such subscription");
      res.json(publicRecord(record));
    },
  );

  app.put(
    "/api/notifications/subscriptions/:id/auto-subscribe",
    authorize,
    (req: Request, res: Response) => {
      const enabled = (req.body as { enabled?: unknown } | null)?.enabled;
      if (typeof enabled !== "boolean") throw err(400, "enabled must be a boolean.");
      const record = deps.store.setAutoSubscribe(String(req.params.id), enabled);
      if (!record) throw err(404, "No such subscription");
      res.json(publicRecord(record));
    },
  );

  app.post(
    "/api/notifications/subscriptions/:id/threads",
    authorize,
    (req: Request, res: Response) => {
      const action = (req.body as { action?: unknown } | null)?.action;
      if (action !== "subscribe" && action !== "unsubscribe" && action !== "mute" && action !== "unmute")
        throw err(400, "action must be subscribe, unsubscribe, mute or unmute.");
      const key = keyOf(req.body);
      const record = deps.store.applyThreadAction(
        String(req.params.id),
        key,
        action as ThreadAction,
      );
      if (!record) throw err(404, "No such subscription");
      res.json(publicRecord(record));
    },
  );

  /** Auto-subscribe hook: the FE calls it after sending a message in a thread. */
  app.post(
    "/api/notifications/subscriptions/:id/auto-subscribe",
    authorize,
    (req: Request, res: Response) => {
      const key = keyOf(req.body);
      const record = deps.store.applyAutoSubscribe(String(req.params.id), key);
      if (!record) throw err(404, "No such subscription");
      res.json(publicRecord(record));
    },
  );
}
