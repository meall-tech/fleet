/**
 * Static content for the #93 About + Settings modal. Extracted so the
 * preserved help-modal learning list stays testable in isolation (#93
 * acceptance: nothing from the old help modal is lost).
 */

export type SettingsSection = "about" | "appearance" | "pwa" | "notifications" | "help";

export const SETTINGS_SECTIONS: Array<{
  id: SettingsSection;
  label: string;
  hint: string;
}> = [
  { id: "about", label: "About", hint: "Product identity, version and install state" },
  { id: "appearance", label: "Appearance", hint: "Mode and color theme" },
  { id: "pwa", label: "PWA install", hint: "Run Fleet as an app" },
  { id: "notifications", label: "Notifications", hint: "Permission and local test" },
  { id: "help", label: "Getting started", hint: "What makes this durable" },
];

export const APP_REPO_URL = "https://github.com/meall-tech/fleet";

/** The six-step list from the former help modal, preserved verbatim. */
export const LEARNING_STEPS: Array<{ n: string; title: string; body: string }> = [
  {
    n: "01",
    title: "Pick a device, start a session",
    body: "Every device in the tree runs the Fleet backend. A session gets its own SQLite database on that device, in the directory you choose.",
  },
  {
    n: "02",
    title: "Send work, then close the browser",
    body: "The device owns the run. Reopening restores committed messages, state and live progress.",
  },
  {
    n: "03",
    title: "Change state and fork",
    body: "Edit App State by hand or through the agent. Every session and fork on a device shares it.",
  },
  {
    n: "04",
    title: "Interrupt deliberately",
    body: "Interrupt stops foreground work and owned subagents. Background jobs continue. Stop all includes them.",
  },
  {
    n: "05",
    title: "Explore the boundaries",
    body: "Queue a follow-up, steer after tools, wait for approval, compact context, reset or inspect raw state.",
  },
  {
    n: "06",
    title: "Restart a device",
    body: "Its tree dims and shows the restart command. Checkpointed jobs recover on boot. Replay-safe tools may rerun. Other interrupted tools return an error.",
  },
];

export const LEARNING_CALLOUT =
  "Durable does not mean exactly-once external effects. Checkpoints protect progress. Tools still need their own idempotency.";
