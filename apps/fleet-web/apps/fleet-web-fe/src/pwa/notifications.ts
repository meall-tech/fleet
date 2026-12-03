/**
 * Notification permission flow (#89 item 7) and Web Push (#95) — client side.
 * The hub is the push server: `subscribeToPush()` registers this browser
 * install with it so the hub can deliver pushes when no visible tab shows the
 * conversation. Everything degrades to a safe no-op; never throws.
 */
export type NotificationPermission = "granted" | "denied" | "default" | "unsupported" | "no-worker";

export type PushSubscribeState =
  | "subscribed"
  | "unsupported"
  | "no-worker"
  | "permission"
  | "no-feature"
  | "failed";

export interface PushFeature {
  available: boolean;
  publicKey?: string;
}

export function notificationsSupported(): boolean {
  return typeof Notification !== "undefined" && "serviceWorker" in navigator;
}

/** Current permission, treating missing APIs as unsupported (never throws). */
export function notificationPermission(): NotificationPermission {
  if (!notificationsSupported()) return "unsupported";
  try {
    return Notification.permission as NotificationPermission;
  } catch {
    return "unsupported";
  }
}

/**
 * Requests permission and confirms the SW registration is ready.
 * Returns the resulting state; never rejects.
 */
export async function requestNotificationAccess(): Promise<NotificationPermission> {
  if (!notificationsSupported()) return "unsupported";
  try {
    const permission = (await Notification.requestPermission()) as NotificationPermission;
    if (permission !== "granted") return permission;
    const registration = await navigator.serviceWorker.ready;
    return registration ? "granted" : "no-worker";
  } catch {
    return "unsupported";
  }
}

/**
 * Fires a local test notification through the SW so routing can be verified
 * without a backend push source. No-op unless permission is granted.
 */
export async function showLocalNotification(title: string, body: string): Promise<boolean> {
  if (notificationPermission() !== "granted") return false;
  try {
    const registration = await navigator.serviceWorker.ready;
    await registration.showNotification(title.slice(0, 160), {
      body: body.slice(0, 240),
      icon: "/pwa/fleet-icon-192.png",
      tag: "fleet-local",
      data: { url: "/" },
    });
    return true;
  } catch {
    return false;
  }
}

// ------------------------------------------------------------------ Web Push (#95)

/** Feature detection against the hub; never throws. */
export async function pushFeature(): Promise<PushFeature> {
  try {
    const r = await fetch("/api/notifications/feature");
    if (!r.ok) return { available: false };
    const data = (await r.json()) as { available?: boolean; publicKey?: string };
    return {
      available: data.available === true && typeof data.publicKey === "string",
      publicKey: data.publicKey,
    };
  } catch {
    return { available: false };
  }
}

/** The push service and browsers disagree about key encoding; this is the standard fix. */
export function urlBase64ToUint8Array(base64: string): Uint8Array<ArrayBuffer> {
  const padding = "=".repeat((4 - (base64.length % 4)) % 4);
  const decoded = atob((base64 + padding).replace(/-/g, "+").replace(/_/g, "/"));
  const output = new Uint8Array(new ArrayBuffer(decoded.length));
  for (let i = 0; i < decoded.length; i++) output[i] = decoded.charCodeAt(i);
  return output;
}

const SUBSCRIPTION_ENDPOINT = "/api/notifications/subscriptions";

/**
 * The scoped push-registration token (#97) the hub serves to any
 * guard-passing request. Falls back to this when the loopback-only operator
 * key is unavailable — i.e. the remote-browser path. Empty on any failure.
 */
export async function fetchRegisterToken(): Promise<string> {
  try {
    const r = await fetch("/api/notifications/register-token");
    if (!r.ok) return "";
    const data = (await r.json()) as { token?: unknown };
    return typeof data.token === "string" && /^[a-f0-9]{64}$/.test(data.token) ? data.token : "";
  } catch {
    return "";
  }
}

/**
 * Resolves the credential used for the subscription endpoints: the local
 * operator key when management handed one out, otherwise the scoped
 * registration token fetched from the hub (#97). Empty when neither exists.
 */
export async function resolvePushCredential(operatorKey: string): Promise<string> {
  if (operatorKey) return operatorKey;
  return fetchRegisterToken();
}

async function pushRegistration(): Promise<ServiceWorkerRegistration | undefined> {
  try {
    return await navigator.serviceWorker.ready;
  } catch {
    return undefined;
  }
}

async function sendSubscription(
  subscription: PushSubscription,
  method: "POST" | "DELETE",
  credential: string,
): Promise<boolean> {
  if (!credential) return false;
  const body =
    method === "POST"
      ? JSON.stringify({ endpoint: subscription.endpoint, keys: subscription.toJSON().keys })
      : undefined;
  try {
    const r = await fetch(
      method === "POST"
        ? SUBSCRIPTION_ENDPOINT
        : `${SUBSCRIPTION_ENDPOINT}/${await idOf(subscription)}`,
      {
        method,
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${credential}`,
        },
        ...(body === undefined ? {} : { body }),
      },
    );
    return r.ok;
  } catch {
    return false;
  }
}

/** Same derivation as the hub: sha256(endpoint) hex, first 32 characters. */
async function idOf(subscription: PushSubscription): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(subscription.endpoint),
  );
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("")
    .slice(0, 32);
}

/** Current push subscription, if the browser has one. Never throws. */
export async function pushSubscription(): Promise<PushSubscription | undefined> {
  if (!notificationsSupported()) return undefined;
  const registration = await pushRegistration();
  try {
    return (await registration?.pushManager.getSubscription()) ?? undefined;
  } catch {
    return undefined;
  }
}

/**
 * Subscribes this browser install to hub push and registers the subscription
 * with the hub (or re-syncs an existing subscription). `operatorKey` is the
 * local operator credential from `/api/network/management`; on a remote
 * browser (management disabled) the scoped push-registration token is fetched
 * from the hub instead (#97), so remote installs subscribe normally. Re-sync
 * on `pushsubscriptionchange` is wired via `listenPushResync()` (the SW
 * signals clients; they re-run this flow).
 */
export async function subscribeToPush(operatorKey: string): Promise<PushSubscribeState> {
  if (!notificationsSupported()) return "unsupported";
  if (notificationPermission() !== "granted") return "permission";
  const registration = await pushRegistration();
  if (!registration?.pushManager) return "no-worker";
  const feature = await pushFeature();
  if (!feature.publicKey) return "no-feature";
  try {
    const existing = await registration.pushManager.getSubscription();
    const subscription =
      existing ??
      (await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(feature.publicKey),
      }));
    const sent = await sendSubscription(subscription, "POST", await resolvePushCredential(operatorKey));
    if (!sent) {
      // The hub never learned about it; an unregistered subscription only
      // wastes browser quota, so roll it back.
      if (!existing) await subscription.unsubscribe().catch(() => {});
      return "failed";
    }
    return "subscribed";
  } catch {
    return "failed";
  }
}

/**
 * Re-sync on `pushsubscriptionchange` (#95): the service worker signals every
 * connected client when the browser rotates the push subscription. Each
 * client then re-runs `subscribeToPush` with the operator credential it reads
 * from the hub. Returns a detach function. Never throws.
 */
export function listenPushResync(
  onSubscribe: (operatorKey: string) => Promise<unknown> = subscribeToPush,
): () => void {
  if (!notificationsSupported()) return () => {};
  const resync = async () => {
    try {
      let credential = "";
      const r = await fetch("/api/network/management");
      if (r.ok) {
        const data = (await r.json()) as { enabled?: boolean; operatorKey?: string };
        if (data.enabled === true && typeof data.operatorKey === "string" && data.operatorKey)
          credential = data.operatorKey;
      }
      // #97: remote browsers get no operator key; fall back to the scoped
      // registration token so the re-sync still registers the subscription.
      if (!credential) credential = await fetchRegisterToken();
      if (!credential) return;
      await onSubscribe(credential);
    } catch {
      /* a failed re-sync is retried on the next subscription change */
    }
  };
  const listener = (event: MessageEvent) => {
    if ((event.data as { type?: unknown } | null)?.type === "fleet:push-resync") void resync();
  };
  navigator.serviceWorker.addEventListener("message", listener);
  return () => navigator.serviceWorker.removeEventListener("message", listener);
}

/** Unsubscribe from both the browser and the hub. Never throws. */
export async function unsubscribePush(operatorKey: string): Promise<boolean> {
  const subscription = await pushSubscription();
  if (!subscription) return false;
  const sent = await sendSubscription(subscription, "DELETE", await resolvePushCredential(operatorKey));
  const dropped = await subscription.unsubscribe().catch(() => false);
  return sent || dropped;
}
