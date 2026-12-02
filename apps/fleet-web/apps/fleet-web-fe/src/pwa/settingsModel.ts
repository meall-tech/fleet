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

/** Copy and action availability for each of the five permission states. */
export function notificationUi(permission: NotificationPermission): NotificationUi {
  switch (permission) {
    case "granted":
      return {
        badge: "Granted",
        tone: "positive",
        description:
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
    return { status: "Installed — Fleet runs as an app in its own window.", showInstall: false, showManualSteps: false, installed: true };
  if (state.event)
    return { status: "Your browser offers to install Fleet.", showInstall: true, showManualSteps: false, installed: false };
  if (state.manual)
    return { status: "This browser has no install prompt; install manually.", showInstall: false, showManualSteps: true, installed: false };
  return { status: "Not installed. Open Fleet as a normal tab; the browser will offer installation when eligible.", showInstall: false, showManualSteps: false, installed: false };
}

/** About-section identity line, e.g. "Version 0.1.0 · build 6bd9f5f". */
export function versionLabel(version: string, build: string): string {
  const parts: string[] = [];
  if (version) parts.push(`Version ${version}`);
  if (build) parts.push(`Build ${build}`);
  return parts.join(" · ");
}
