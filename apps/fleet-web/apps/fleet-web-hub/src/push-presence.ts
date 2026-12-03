// Presence bookkeeping for push suppression (#95, revised by #99 and #101).
//
// Every browser tab reports, over its /api/stream connection, whether it is
// focused (document.hasFocus()), which conversation it currently shows and —
// since #101 — which install (push subscription) it belongs to.
// The decided suppression policy (#99, revised by #101 operator decision):
// delivery to install S for conversation key K is suppressed ONLY when a tab
// belonging to S itself is focused-and-showing-K AND its presence is fresh.
// A focused window on ANOTHER install never mutes this install's push (#101:
// per-install, not global, suppression). Open-but-unfocused windows and
// backgrounded/closed phone apps always receive the push.
//
// Freshness: the tab re-reports (heartbeat) about every 15 s while the page
// is open (browser timer clamping in the background only makes heartbeats
// rarer, which fails open to delivery — acceptable and intended). A presence
// older than the TTL is ignored entirely, so a backgrounded tab whose last
// report said "focused, viewing K" cannot suppress pushes to K forever.
export interface TabPresence {
  /** Focused per document.hasFocus(); only a focused tab can suppress. */
  focused: boolean;
  /** `conversationKey` of the conversation the tab currently shows, if any. */
  viewing?: string;
  /** #101: sha256(endpoint) prefix identifying the tab's push subscription
   * (its install). Absent = a legacy/anonymous tab, which never suppresses. */
  installId?: string;
  /** Hub clock (ms) of the last presence report; stamped by the mux. */
  lastSeen?: number;
}

/** Presence expires this long after its last report (hard-coded per #99). */
export const PRESENCE_TTL_MS = 45_000;
/** The tab's heartbeat cadence while the page is open (hard-coded per #99). */
export const HEARTBEAT_MS = 15_000;

export class PresenceMap {
  private tabs = new Map<string, TabPresence>();

  /** Store a tab's presence, stamping it with the hub clock. */
  set(streamId: string, presence: TabPresence, now: number = Date.now()) {
    this.tabs.set(streamId, { ...presence, lastSeen: now });
  }

  delete(streamId: string) {
    this.tabs.delete(streamId);
  }

  /** Live presences: entries older than the TTL are dropped (fail open). */
  list(now: number = Date.now()): TabPresence[] {
    return [...this.tabs.values()].filter(
      (p) => p.lastSeen === undefined || now - p.lastSeen <= PRESENCE_TTL_MS,
    );
  }
}

/**
 * #101 per-install suppression: deliver to install `installId` for conversation
 * key `key` exactly when no FRESH presence of that SAME install is focused and
 * currently showing the conversation. A tab without `installId` (legacy or a
 * browser that never subscribed — it has no push to suppress anyway) and an
 * expired presence never suppress: everything else fails open to delivery.
 */
export function shouldDeliver(
  presences: readonly TabPresence[],
  key: string,
  installId: string | undefined,
): boolean {
  if (!installId) return true;
  return !presences.some(
    (presence) =>
      presence.installId === installId &&
      presence.focused &&
      presence.viewing === key,
  );
}
