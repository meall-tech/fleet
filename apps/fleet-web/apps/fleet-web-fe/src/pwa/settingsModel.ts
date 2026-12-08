/**
 * Pure presentation model for the #93 About + Settings modal.
 *
 * Keeps the copy, badge tone and action availability for the Notifications
 * and PWA-install sections in one testable place, so the Vue component stays
 * a thin renderer. No browser APIs are touched here.
 */
import type { NotificationPermission } from "./notifications";
import type { InstallState } from "./install";

export interface NotificationUi {
  /** Badge text shown for the current permission state. */
  badge: string;
  /** Visual tone for the badge (maps to Fleet Badge styling). */
  tone: "positive" | "negative" | "neutral" | "warn";
  /** Plain-language status sentence shown under the badge. */
  description: string;
  /** Whether the "Enable notifications" action is offered. */
  canEnable: boolean;
  /** Whether the "Send test notification" action is enabled. */
  canTest: boolean;
}

export interface PushUi {
  /** Short status line, e.g. "Push active" or "Not subscribed". */
  badge: string;
  /** Visual tone for the badge (maps to Fleet Badge styling). */
  tone: "positive" | "negative" | "neutral" | "warn";
  /** Plain-language status sentence shown under the badge. */
  description: string;
  /** Whether the hub exposes a Web Push source. */
  available: boolean;
  /** Whether this browser install is subscribed with the hub. */
  active: boolean;
}

/**
 * Push status for the settings surface (#95). `available` means the hub
 * exposes a Web Push source; `active` means this browser install is
 * subscribed with the hub. Permission still gates everything: without it the
 * push state cannot exist.
 */
export function pushUi(
  permission: NotificationPermission,
  available: boolean,
  active: boolean,
): PushUi {
  if (permission === "denied")
    return {
      badge: "Push unavailable",
      tone: "negative",
      description:
        "Notifications were blocked in this browser, so push cannot be enabled. Re-enable them in the site settings of your browser.",
      available,
      active,
    };
  if (permission !== "granted")
    return {
      badge: "Not subscribed",
      tone: "neutral",
      description: "Enable notifications first; push is then registered with the Fleet hub.",
      available,
      active,
    };
  if (!available)
    return {
      badge: "No push source",
      tone: "warn",
      description: "This hub has no Web Push source, so notifications work locally only.",
      available,
      active,
    };
  if (active)
    return {
      badge: "Push active",
      tone: "positive",
      description:
        "Web Push is active. You get a notification when an agent finishes, a durable job completes or input is needed — unless a focused Fleet tab is showing that conversation.",
      available,
      active,
    };
  return {
    badge: "Not subscribed",
    tone: "neutral",
    description:
      "Notifications are granted but this browser is not subscribed to the Fleet hub yet.",
    available,
    active,
  };
}

/** Copy and action availability for each of the five permission states. */
export function notificationUi(permission: NotificationPermission, push?: PushUi): NotificationUi {
  const grantedCopy = push
    ? push.tone === "positive"
      ? "Notifications are enabled and Web Push is active: finished turns, durable jobs and operator-input requests reach you while Fleet is in the background."
      : push.available === false
        ? "Notifications are enabled; local test notifications work. This hub has no Web Push source yet, so background delivery is unavailable."
        : "Notifications are enabled. Finish the push subscription below to be notified while Fleet is in the background."
    : undefined;
  switch (permission) {
    case "granted":
      return {
        badge: "Granted",
        tone: "positive",
        description:
          grantedCopy ??
          "Notifications are enabled. Local test notifications work now; real push starts once the Fleet backend has a notification source.",
        canEnable: false,
        canTest: true,
      };
    case "denied":
      return {
        badge: "Denied",
        tone: "negative",
        description:
          "Notifications were blocked in this browser. Re-enable them in the site settings of your browser to use them here.",
        canEnable: false,
        canTest: false,
      };
    case "default":
      return {
        badge: "Not asked yet",
        tone: "neutral",
        description:
          "Fleet has not asked for notification permission yet. Enabling shows a browser prompt; you stay in control.",
        canEnable: true,
        canTest: false,
      };
    case "no-worker":
      return {
        badge: "No service worker",
        tone: "warn",
        description:
          "Permission was granted, but the Fleet service worker is not active yet. Reload this page so routed notifications and the local test can work.",
        canEnable: false,
        canTest: false,
      };
    case "unsupported":
      return {
        badge: "Unsupported",
        tone: "neutral",
        description:
          "This browser does not support notifications or service workers. Fleet keeps running; notification routing is unavailable.",
        canEnable: false,
        canTest: false,
      };
  }
}

export interface InstallUi {
  /** One-line status shown in the PWA section. */
  status: string;
  /** Whether the native "Install" button should be shown. */
  showInstall: boolean;
  /** Whether manual platform steps should be shown. */
  showManualSteps: boolean;
  /** Whether the app is already running installed/standalone. */
  installed: boolean;
}

/** Copy and action availability derived from the #89 install state machine. */
export function installUi(state: InstallState): InstallUi {
  if (state.installed)
    return {
      status: "Installed — Fleet runs as an app in its own window.",
      showInstall: false,
      showManualSteps: false,
      installed: true,
    };
  if (state.event)
    return {
      status:
        "Your browser can install Fleet as an app: a home-screen or dock shortcut, its own window without browser chrome, push notifications when Fleet is in the background, and offline access to your saved assets.",
      showInstall: true,
      showManualSteps: false,
      installed: false,
    };
  if (state.manual)
    return {
      status: "This browser has no install prompt; install manually.",
      showInstall: false,
      showManualSteps: true,
      installed: false,
    };
  return {
    status:
      "Not installed. Open Fleet as a normal tab; the browser will offer installation when eligible.",
    showInstall: false,
    showManualSteps: false,
    installed: false,
  };
}

/** About-section identity line, e.g. "Version 0.1.0 · build 6bd9f5f". */
export function versionLabel(version: string, build: string): string {
  const parts: string[] = [];
  if (version) parts.push(`Version ${version}`);
  if (build) parts.push(`Build ${build}`);
  return parts.join(" · ");
}

// ------------------------------------------------------------------ #99 per-thread push model

/** This install's per-thread push state for one conversation. */
export type ThreadPushState = "subscribed" | "muted" | "not-subscribed";

/** Which per-thread actions make sense from a given state. */
export interface ThreadPushActions {
  subscribe: boolean;
  unsubscribe: boolean;
  mute: boolean;
  unmute: boolean;
}

/**
 * Derives the bell-modal state for one conversation from the install's
 * subscription state (#99). A thread in both `threads` and `muted` counts as
 * muted — the operator decision is that muted always wins.
 */
export function threadPushState(
  mode: "all" | "selected",
  threads: readonly string[],
  muted: readonly string[],
  key: string,
): ThreadPushState {
  if (muted.includes(key)) return "muted";
  if (mode === "selected" && threads.includes(key)) return "subscribed";
  return "not-subscribed";
}

/** Action availability per state; the modal disables what does not apply. */
export function threadPushActions(state: ThreadPushState): ThreadPushActions {
  switch (state) {
    case "subscribed":
      return { subscribe: false, unsubscribe: true, mute: true, unmute: false };
    case "muted":
      return { subscribe: false, unsubscribe: false, mute: false, unmute: true };
    case "not-subscribed":
      return { subscribe: true, unsubscribe: false, mute: true, unmute: false };
  }
}

/** Plain-language badge for the bell modal's state line. */
export function threadPushBadge(state: ThreadPushState): { badge: string; tone: "positive" | "negative" | "neutral" | "warn" } {
  switch (state) {
    case "subscribed":
      return { badge: "Subscribed", tone: "positive" };
    case "muted":
      return { badge: "Muted", tone: "negative" };
    case "not-subscribed":
      return { badge: "Not subscribed", tone: "neutral" };
  }
}

/**
 * Settings-surface summary of this install's notification mode (#99):
 * "All conversations" or "N selected threads".
 */
export function subscriptionModeUi(
  mode: "all" | "selected",
  threadCount: number,
): { label: string; badge: string } {
  if (mode === "all")
    return { label: "All conversations", badge: "All conversations" };
  return {
    label: `${threadCount} selected thread${threadCount === 1 ? "" : "s"}`,
    badge: `${threadCount} selected thread${threadCount === 1 ? "" : "s"}`,
  };
}

/** Copy for the global auto-subscribe toggle in the Notifications section. */
export function autoSubscribeUi(enabled: boolean): { label: string; description: string } {
  return enabled
    ? {
        label: "Auto-subscribe to threads you message",
        description:
          "On. Sending a message in a thread selects it for push notifications. Muted threads are never re-added.",
      }
    : {
        label: "Auto-subscribe to threads you message",
        description:
          "Off. Nothing is auto-added; you choose threads from the bell button in each conversation.",
      };
}
