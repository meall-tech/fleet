// Hub push service (#95): payload building, the web-push sender, and the
// authenticated subscription endpoints. The hub is the single authenticated
// aggregation point, so pushes for completed turns, durable-job completions
// and operator-input-pending originate here; device backends are untouched.
import type { Request, Response, RequestHandler, Express } from "express";
import * as webpush from "web-push";
import type { PushEvent } from "./push-detect.js";
import type { SubscriptionStore } from "./push-subscriptions.js";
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
 * Subscription endpoints. They reuse the hub's local operator authorization
 * (the same Bearer key that /api/network/management hands to loopback
 * requests), on top of the existing host/origin guard: single-operator
 * deployment, no #38 identities.
 */
export function mountPush(
  app: Express,
  deps: { keys: VapidKeys; store: SubscriptionStore; authorize: RequestHandler },
): void {
  // Feature detection for the settings surface; the public key is public.
  app.get("/api/notifications/feature", (_req: Request, res: Response) =>
    res.json({ available: true, publicKey: deps.keys.publicKey }),
  );
  app.get("/api/notifications/vapid", (_req: Request, res: Response) =>
    res.json({ publicKey: deps.keys.publicKey }),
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

  app.post("/api/notifications/subscriptions", deps.authorize, (req: Request, res: Response) => {
    const record = deps.store.upsert(validSubscription(req.body));
    res.json({ ok: true, id: record.id });
  });
  app.delete(
    "/api/notifications/subscriptions/:id",
    deps.authorize,
    (req: Request, res: Response) => {
      if (!deps.store.delete(String(req.params.id))) throw err(404, "No such subscription");
      res.json({ ok: true });
    },
  );
}
