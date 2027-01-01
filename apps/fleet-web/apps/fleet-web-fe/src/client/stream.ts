// One browser connection to the hub: EventSource('/api/stream'). The first frame names the
// stream; named slots (device, session, agent) map to subscription keys that a debounced
// PUT /api/stream/:id sends. Every (re)connect opens fresh upstreams, so each model restarts
// from its server snapshot.
import type { Frame, MuxFrame, NetworkDevice } from "@sdk/api";

/** A subscription handle. The classic feeds use "device"/"session"/"agent";
 * per-conversation chat scopes use "agent:<id>"/"session:<id>" handles, so many
 * conversations can be subscribed concurrently (frames route by key). */
export type Slot = string;
export type StreamState = "connecting" | "live" | "offline";

// Presence heartbeat (#99, cadence revised by #103): while the page is open
// the tab re-reports focus + shown conversation every 12 s; the hub drops
// presence older than 25 s (PRESENCE_TTL_MS), so a stale "focused, viewing K"
// report cannot suppress pushes forever. 12 s keeps two heartbeats inside the
// 25 s window despite mobile timer jitter; going hidden is covered by the
// immediate focused:false report below, not by the heartbeat (background
// timers are throttled and cannot be relied on).
export const HEARTBEAT_MS = 12_000;
// Background resilience (#99): on returning to a visible tab, a frame older
// than this means the SSE socket was likely suspended (it may sit in
// CONNECTING forever without firing onerror), so the stream is recreated and
// re-subscribed from the hub's snapshots.
export const RESYNC_STALE_MS = 15_000;
// issue-121 follow-up: an unreachable hub does NOT move EventSource to CLOSED —
// it keeps retrying from CONNECTING and fires error events forever, so the
// plain `readyState === CLOSED` gate never fires and the UI stuck on
// "connecting". Instead: while not live, if no frame arrives within this
// window after the latest error/start, model the hub as offline. 8 s matches
// the SW navigation timeout; a normal hub restart delivers hello well inside
// it, so it cannot false-positive.
export const UNREACHABLE_OFFLINE_MS = 8_000;

export class HubStream {
  state: StreamState = "connecting";
  private source?: EventSource;
  private streamId = "";
  private slots = new Map<Slot, string>();
  private fresh = new Set<string>();
  private applied: string[] = [];
  private presenceState: { focused?: boolean; viewing?: string } = {};
  /** A changed presence must reach the hub even when the subscription set is unchanged. */
  private presenceDirty = false;
  /** #101: this tab's install id (push subscription id) carried on every
   * presence report; undefined = anonymous, which never suppresses anything. */
  private installId?: string;
  /** #101: resolves the current install id from the push subscription. The
   * subscription can change at runtime (subscribe/unsubscribe/re-sync), so
   * each heartbeat re-resolves; a transient failure fails open for that
   * report and the next heartbeat retries. */
  private installIdResolver?: () => Promise<string | undefined>;
  private routes = new Map<Slot, Set<(frame: Frame) => void>>();
  private networkFns = new Set<(devices: NetworkDevice[]) => void>();
  private stateFns = new Set<(state: StreamState) => void>();
  private timer?: ReturnType<typeof setTimeout>;
  private heartbeat?: ReturnType<typeof setInterval>;
  private lastFrameAt = 0;
  /** issue-121 follow-up: fires when no frame arrived within
   * UNREACHABLE_OFFLINE_MS of the last error/start while not live. */
  private unreachableTimer?: ReturnType<typeof setTimeout>;
  /** issue-121 follow-up: true while 'offline' was set by the bounded
   * unreachable gate (as opposed to a CLOSED event). While set, repeated
   * CONNECTING error events must not downgrade back to 'connecting'. */
  private offlineByGate = false;
  private flushing = Promise.resolve();

  /** #103: injectable transport for non-browser tests. `fetch` replaces the
   * global fetch used for every PUT; `beacon` replaces
   * `navigator.sendBeacon` on unload paths (undefined = use the real one). */
  constructor(
    private readonly transport: { fetch?: typeof fetch; beacon?: (url: string, data: string) => boolean } = {},
  ) {}

  private get fetcher(): typeof fetch {
    return this.transport.fetch ?? ((url, init) => globalThis.fetch(url, init));
  }

  start() {
    this.source?.close();
    this.streamId = "";
    this.lastFrameAt = Date.now();
    this.source = new EventSource("/api/stream");
    this.source.onmessage = (e) => this.receive(JSON.parse(e.data) as MuxFrame);
    // issue-121 follow-up: a start with no error events AND no frames (a hung
    // connection attempt) must also be bounded, not just the error path.
    this.armUnreachableCheck();
    // EventSource reconnects on its own; the next hello re-sends the subscriptions.
    this.source.onerror = () => {
      this.streamId = "";
      // issue-121 follow-up: do not downgrade a detected outage — an unreachable
      // server keeps firing errors from CONNECTING forever, and resetting to
      // 'connecting' here would oscillate offline↔connecting every window.
      if (this.source?.readyState === EventSource.CLOSED) {
        this.offlineByGate = false;
        this.setState("offline");
      } else if (!this.offlineByGate) this.setState("connecting");
      if (this.source?.readyState === EventSource.CLOSED) setTimeout(() => this.start(), 2000);
      // issue-121 follow-up: an unreachable server keeps readyState CONNECTING
      // and retries indefinitely, so no CLOSED transition ever comes. Arm the
      // bounded no-frame check: if hello does not arrive in time, we go
      // offline. The next hello (setState('live')) restores the normal flow.
      this.armUnreachableCheck();
    };
    this.startHeartbeat();
    // #101: resolve the install id for the first/re-connected reports too;
    // a resolution failure fails open until the next heartbeat.
    void this.refreshInstallId();
  }

  stop() {
    clearTimeout(this.timer);
    clearTimeout(this.unreachableTimer);
    this.clearHeartbeat();
    this.source?.close();
  }

  /** issue-121 follow-up: while the stream is not live, a bounded window
   * without any frame after the latest (re)start/error means the server is
   * unreachable — EventSource stays CONNECTING forever in that case, so this
   * is the only signal available. Any received frame disarms the check; a
   * hello 'stream' frame additionally moves the state to live, restoring the
   * normal flow. The CLOSED reconnect path is unchanged and compatible. */
  private armUnreachableCheck() {
    clearTimeout(this.unreachableTimer);
    this.unreachableTimer = setTimeout(() => {
      this.unreachableTimer = undefined;
      if (this.state !== "connecting") return;
      this.offlineByGate = true;
      this.setState("offline");
    }, UNREACHABLE_OFFLINE_MS);
  }

  /** Point a slot at a subscription key (or clear it). A changed key always gets a fresh snapshot. */
  set(slot: Slot, key?: string) {
    if (this.slots.get(slot) === key) return;
    if (key) {
      this.slots.set(slot, key);
      this.fresh.add(key);
    } else this.slots.delete(slot);
    this.schedule();
  }

  /** #121: force a fresh snapshot for a slot even when its key is unchanged.
   * Used by the chat's Retry affordance to reconnect the agent handle: the
   * flush() reopen path drops and re-adds the key, so the hub replays it. */
  resubscribe(slot: Slot) {
    const key = this.slots.get(slot);
    if (!key) return;
    this.fresh.add(key);
    this.schedule(0);
  }

  route(slot: Slot, fn: (frame: Frame) => void) {
    const set = this.routes.get(slot) ?? new Set();
    set.add(fn);
    this.routes.set(slot, set);
    return () => {
      set.delete(fn);
      if (!set.size) this.routes.delete(slot);
    };
  }

  onNetwork(fn: (devices: NetworkDevice[]) => void) {
    this.networkFns.add(fn);
    return () => void this.networkFns.delete(fn);
  }

  onState(fn: (state: StreamState) => void) {
    this.stateFns.add(fn);
    return () => void this.stateFns.delete(fn);
  }

  /** #101: inject the install-id resolver (reads the push subscription and
   * derives the id the hub assigns). Call after the stream is created. */
  setInstallIdResolver(resolver?: () => Promise<string | undefined>) {
    this.installIdResolver = resolver;
  }

  /** #101: set the reported install id. `undefined` = no push subscription:
   * presence is reported anonymously, which can never suppress a push. */
  setInstallId(id: string | undefined) {
    if (this.installId === id) return;
    this.installId = id;
    // The next PUT (heartbeat cadence) must carry the new identity so a
    // re-subscribe does not leave the hub matching the old install id.
    this.presenceDirty = true;
    this.schedule(0);
  }

  /** #101: re-resolve the install id from the current push subscription.
   * A resolution failure fails open for the next report (no install id);
   * the heartbeat retries. */
  async refreshInstallId(): Promise<void> {
    if (!this.installIdResolver) return;
    let id: string | undefined;
    try {
      id = await this.installIdResolver();
    } catch {
      id = undefined; // transient failure: fail open this report
    }
    this.setInstallId(id);
  }

  /** Report tab presence for push suppression (#99): focus + shown
   * conversation. Only a focused tab can suppress; the value is re-sent on
   * every (re)connect from this latest state. */
  presence(focused: boolean, viewing?: string) {
    const next = { focused, ...(focused && viewing ? { viewing } : {}) };
    const before = this.presenceState;
    this.presenceState = next;
    if (before.focused !== focused || before.viewing !== viewing) {
      this.presenceDirty = true;
      this.schedule(0);
    }
  }

  /** Background resilience (#99): when the tab becomes visible again after a
   * likely suspension, recreate the EventSource so missed frames are replayed
   * from the hub snapshots. With a recent frame nothing happens — the socket
   * is healthy and the CLOSED-state reconnect path still owns failures. */
  noteVisible(now: number = Date.now()) {
    if (now - this.lastFrameAt <= RESYNC_STALE_MS) return;
    this.start();
  }

  private setState(state: StreamState) {
    if (state === this.state) return;
    this.state = state;
    for (const fn of this.stateFns) fn(state);
  }

  private receive(m: MuxFrame) {
    const frame = m.frame;
    this.lastFrameAt = Date.now();
    // issue-121 follow-up: a frame proves the hub is reachable — disarm the
    // unreachable check started by the last error/reconnect.
    clearTimeout(this.unreachableTimer);
    if (frame.type === "stream") {
      this.streamId = frame.streamId;
      this.applied = [];
      this.offlineByGate = false;
      this.setState("live");
      this.schedule(0);
      return;
    }
    if (frame.type === "network") {
      for (const fn of this.networkFns) fn(frame.devices);
      return;
    }
    // #162: the hub skipped one oversized frame and asks this tab to resync: reopen the affected subscription for a
    // fresh (snapshot-bounded) replay. Unknown to older clients it would just be ignored by the model's apply().
    if (frame.type === "resync") {
      const slot = [...this.slots.entries()].find(([, k]) => k === m.sub)?.[0];
      if (slot) this.resubscribe(slot);
      return;
    }
    for (const [slot, key] of this.slots)
      if (key === m.sub) for (const fn of this.routes.get(slot) ?? []) fn(frame);
  }

  private schedule(ms = 30) {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.flushing = this.flushing.then(() => this.flush());
    }, ms);
  }

  private startHeartbeat() {
    this.clearHeartbeat();
    this.heartbeat = setInterval(() => this.sendPresence(), HEARTBEAT_MS);
  }

  /** #103 immediate hidden report: the moment the app goes hidden the
   * heartbeat can no longer be trusted (browsers throttle background timers),
   * so flip the reported presence to focused:false right away with a
   * keepalive PUT — no wait for the next heartbeat tick. The heartbeat is
   * cleared while hidden; reportVisible() restarts it on the way back. */
  reportHidden() {
    this.clearHeartbeat();
    this.presenceState = { focused: false };
    const streamId = this.streamId;
    if (!streamId) return;
    void this.putHidden(streamId);
  }

  /** #103 unload report (pagehide): fetch may not complete during unload, so
   * prefer `navigator.sendBeacon` (POST /api/stream/:id/presence, small JSON
   * body); a missing or failing beacon falls back to a keepalive PUT. */
  reportUnload() {
    const streamId = this.streamId;
    if (!streamId) return;
    const body = JSON.stringify({
      focused: false,
      ...(this.installId ? { installId: this.installId } : {}),
    });
    const beacon =
      this.transport.beacon ??
      (typeof navigator !== "undefined" && navigator.sendBeacon
        ? navigator.sendBeacon.bind(navigator)
        : undefined);
    if (beacon?.(`/api/stream/${streamId}/presence`, body)) return;
    void this.putHidden(streamId);
  }

  /** #103: the tab is visible again — resume the heartbeat (cleared while
   * hidden) and let the caller re-report hasFocus()/the shown conversation. */
  reportVisible() {
    this.startHeartbeat();
  }

  /** The hidden/unload presence PUT: focused:false, keepalive so the browser
   * tries to complete it even while unloading. Fire-and-forget: an unload
   * report must never schedule reconnects or throw. */
  private async putHidden(streamId: string) {
    try {
      await this.fetcher(`/api/stream/${streamId}`, {
        method: "PUT",
        keepalive: true,
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          subs: [...new Set(this.slots.values())],
          focused: false,
          ...(this.installId ? { installId: this.installId } : {}),
        }),
      });
    } catch {
      /* nothing left to do on an unload path */
    }
  }

  private clearHeartbeat() {
    if (this.heartbeat !== undefined) clearInterval(this.heartbeat);
    this.heartbeat = undefined;
  }

  /** Presence heartbeat: an unconditional PUT carrying the current presence
   * (and subscription set — idempotent hub-side, replay-safe). The install id
   * is refreshed alongside the report (#101), without gating conversation control. */
  private sendPresence() {
    if (!this.streamId) return;
    // Push/SW discovery is optional and may never settle (notably in dev).
    // Never put it in the serialized conversation-control queue.
    void this.refreshInstallId();
    this.flushing = this.flushing.then(async () => {
      if (this.streamId) await this.put(this.streamId, [...new Set(this.slots.values())]);
    });
    void this.flushing;
  }

  private async flush() {
    const streamId = this.streamId;
    if (!streamId) return;
    const subs = [...new Set(this.slots.values())];
    // A changed presence always PUTs, even with an unchanged subscription set:
    // the subscription PUT is the presence carrier the hub timestamps (#99).
    const presenceChanged = this.presenceDirty;
    this.presenceDirty = false;
    // A key re-selected while its upstream is still open would get no new snapshot: drop it once.
    const reopen = subs.filter((k) => this.fresh.has(k) && this.applied.includes(k));
    this.fresh.clear();
    if (
      reopen.length &&
      !(await this.put(
        streamId,
        subs.filter((k) => !reopen.includes(k)),
      ))
    ) {
      for (const key of reopen) this.fresh.add(key);
      this.presenceDirty ||= presenceChanged;
      this.schedule(1000);
      return;
    }
    if (subs.join("\n") !== this.applied.join("\n") || reopen.length || presenceChanged)
      await this.put(streamId, subs);
  }

  private async put(streamId: string, subs: string[], presence = true) {
    try {
      const r = await this.fetcher(`/api/stream/${streamId}`, {
        method: "PUT",
        // One stalled control request must not block every conversation forever.
        signal: AbortSignal.timeout(10_000),
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          subs,
          ...(presence ? { ...this.presenceState, ...(this.installId ? { installId: this.installId } : {}) } : {}),
        }),
      });
      if (r.ok) {
        await r.text();
        // A late response from an old SSE connection is not current state.
        if (streamId !== this.streamId) return false;
        this.applied = subs;
        return true;
      }
      if (r.status === 404 && streamId === this.streamId) this.start();
      else console.warn("subscription rejected", await r.text());
    } catch {
      this.schedule(1000);
    }
    return false;
  }
}
