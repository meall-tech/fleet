// Presence bookkeeping for push suppression (#95, revised by #99).
//
// Every browser tab reports, over its /api/stream connection, whether it is
// focused (document.hasFocus()) and which conversation it currently shows.
// The decided suppression policy (#99, operator decision A): push is
// suppressed ONLY when a tab is focused-and-showing-that-conversation AND its
// presence is fresh. Open-but-unfocused desktop windows and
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
 * Push is suppressed exactly when some fresh presence is focused and currently
 * showing the conversation. A visible-but-unfocused tab, a tab viewing another
 * conversation, an expired presence and a stream that never reported presence
 * all fail open to delivery.
 */
export function shouldPush(presences: readonly TabPresence[], key: string): boolean {
  return !presences.some(
    (presence) => presence.focused && presence.viewing === key,
  );
}
