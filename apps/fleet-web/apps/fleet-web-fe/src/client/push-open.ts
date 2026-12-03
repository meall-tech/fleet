// Push deep-link (#95): the service worker's notificationclick focuses a
// client and hands it the conversation identity of the tapped notification.
// Selecting it opens the same conversation the browser's unread indicator
// would have (device/session/agent ids, replyKey semantics).
import { select } from "./store";
import type { AgentTarget } from "./composables";

export function listenPushOpen() {
  navigator.serviceWorker?.addEventListener("message", (event) => {
    const data = (event as MessageEvent).data as
      | { type?: string; deviceId?: unknown; sessionId?: unknown; agentId?: unknown }
      | undefined;
    if (data?.type !== "fleet:push-open") return;
    // Only a visible tab acts on the tap; a hidden tab must not change its
    // selection behind the operator's back. The SW broadcasts to all clients.
    if (document.visibilityState !== "visible") return;
    if (
      typeof data.deviceId !== "string" ||
      typeof data.sessionId !== "string" ||
      typeof data.agentId !== "number"
    )
      return;
    const target: AgentTarget = {
      deviceId: data.deviceId,
      sessionId: data.sessionId,
      agentId: data.agentId,
    };
    select(target);
  });
}
