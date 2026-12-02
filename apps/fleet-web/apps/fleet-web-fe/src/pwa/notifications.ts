/**
 * Notification permission flow (#89 item 7) — client substrate only.
 * No backend notification source or Web Push subscription exists yet, so
 * everything degrades to a safe no-op; the SW already carries push /
 * notificationclick handlers for when a source lands.
 */
export type NotificationPermission =
  | "granted"
  | "denied"
  | "default"
  | "unsupported"
  | "no-worker";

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
