// Presence bookkeeping for push suppression (#95).
//
// Every browser tab reports, over its /api/stream connection, whether it is
// visible and which conversation it currently shows. The decided suppression
// policy: push only when NO tab is visible-and-showing-that-conversation.
// Hidden or closed tabs always receive the push.
export interface TabPresence {
  visible: boolean;
  /** `conversationKey` of the conversation the tab currently shows, if any. */
  viewing?: string;
}

export class PresenceMap {
  private tabs = new Map<string, TabPresence>();

  set(streamId: string, presence: TabPresence) {
    this.tabs.set(streamId, presence);
  }

  delete(streamId: string) {
    this.tabs.delete(streamId);
  }

  list(): TabPresence[] {
    return [...this.tabs.values()];
  }
}

/**
 * Push is suppressed exactly when some visible tab is currently showing the
 * conversation. An open-but-hidden tab never suppresses; a stream that has
 * not reported presence yet also never suppresses (fail open to delivery).
 */
export function shouldPush(presences: readonly TabPresence[], key: string): boolean {
  return !presences.some((presence) => presence.visible && presence.viewing === key);
}
