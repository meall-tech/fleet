// Web Push subscription persistence (#95). One small JSON store under the hub
// data directory (FLEET_HOME), keyed per browser install: a subscription's id
// is derived from its push endpoint, so a re-subscribe from the same browser
// upserts instead of duplicating.
import { createHash, randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { parseConversationKey } from "./push-detect.js";

/** Per-install notification mode (#99): everything, or only chosen threads. */
export type PushSubscriptionMode = "all" | "selected";

export interface PushSubscriptionRecord {
  /** sha256(endpoint) prefix; stable across hub restarts. */
  id: string;
  endpoint: string;
  keys: { p256dh: string; auth: string };
  /** Browser install that created the subscription (its own device id, optional). */
  deviceId?: string;
  /** #99: "all" delivers every conversation except `muted`; "selected" only `threads`. */
  mode: PushSubscriptionMode;
  /** Conversation keys (`replyKey` JSON [device, session, agent]) for mode "selected". */
  threads: string[];
  /** Muted conversation keys: never delivered, never auto re-added (muted wins). */
  muted: string[];
  /** Global auto-subscribe toggle (#99, default ON): sending a message selects the thread. */
  autoSubscribe: boolean;
  createdAt: number;
  updatedAt: number;
}

const stringList = (value: unknown): string[] | undefined => {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.some((k) => typeof k !== "string")) return undefined;
  // Keep only keys that parse as conversation keys; a corrupted row must not
  // wedge the whole record.
  const valid: string[] = [];
  for (const key of value as string[]) {
    try {
      parseConversationKey(key);
      valid.push(key);
    } catch {
      /* drop the malformed key */
    }
  }
  return valid;
};

const jsonRecord = (value: unknown): PushSubscriptionRecord | undefined => {
  if (!value || typeof value !== "object") return undefined;
  const r = value as Record<string, unknown>;
  if (typeof r.endpoint !== "string" || !r.endpoint.startsWith("https://")) return undefined;
  const keys = (r.keys ?? {}) as Record<string, unknown>;
  if (typeof keys.p256dh !== "string" || typeof keys.auth !== "string") return undefined;
  return {
    id: subscriptionId(r.endpoint),
    endpoint: r.endpoint,
    keys: { p256dh: keys.p256dh, auth: keys.auth },
    ...(typeof r.deviceId === "string" && r.deviceId ? { deviceId: r.deviceId } : {}),
    // #99 migration: pre-existing records default to mode "all" with empty
    // thread/muted sets — exactly today's delivery behavior — and the global
    // auto-subscribe toggle defaults ON (operator decision).
    mode: r.mode === "selected" ? "selected" : "all",
    threads: stringList(r.threads) ?? [],
    muted: stringList(r.muted) ?? [],
    autoSubscribe: typeof r.autoSubscribe === "boolean" ? r.autoSubscribe : true,
    createdAt: typeof r.createdAt === "number" ? r.createdAt : 0,
    updatedAt: typeof r.updatedAt === "number" ? r.updatedAt : 0,
  };
};

/**
 * Per-subscription delivery decision (#99, operator decision 1: muted always
 * wins). `mode "selected"` delivers only threads on the list; `mode "all"`
 * delivers everything except muted conversations.
 */
export function shouldDeliverTo(record: PushSubscriptionRecord, key: string): boolean {
  if (record.muted.includes(key)) return false;
  return record.mode === "all" || record.threads.includes(key);
}

export type ThreadAction = "subscribe" | "unsubscribe" | "mute" | "unmute";

/**
 * Pure per-thread state transition (#99). Mute removes the thread from
 * `threads` and adds it to `muted` (blocking delivery and auto re-add);
 * unmute removes it from `muted` (it becomes "not subscribed").
 */
export function threadAction(
  record: PushSubscriptionRecord,
  key: string,
  action: ThreadAction,
): PushSubscriptionRecord {
  const without = (list: string[], k: string) => list.filter((x) => x !== k);
  const threads = without(record.threads, key);
  const muted = without(record.muted, key);
  if (action === "subscribe") threads.push(key);
  else if (action === "mute") muted.push(key);
  return { ...record, threads, muted };
}

/**
 * Global auto-subscribe rule (#99, operator decision C): with the toggle ON,
 * sending a message in a thread switches the install to mode "selected" and
 * adds the thread — unless it is muted, in which case nothing happens (muted
 * wins, and muted threads are never re-added). Toggle OFF changes nothing.
 */
export function autoSubscribeThread(
  record: PushSubscriptionRecord,
  key: string,
): PushSubscriptionRecord {
  if (!record.autoSubscribe || record.muted.includes(key)) return record;
  if (record.mode === "selected" && record.threads.includes(key)) return record;
  return { ...record, mode: "selected", threads: [...record.threads, key] };
}

export const subscriptionId = (endpoint: string) =>
  createHash("sha256").update(endpoint).digest("hex").slice(0, 32);

export class SubscriptionStore {
  private subscriptions = new Map<string, PushSubscriptionRecord>();
  private loaded = false;

  constructor(
    private readonly file: string,
    private readonly now: () => number = Date.now,
  ) {}

  /** Tolerant read: a corrupt or missing file leaves an empty store. */
  load(): void {
    this.loaded = true;
    this.subscriptions.clear();
    let raw: unknown;
    try {
      raw = JSON.parse(readFileSync(this.file, "utf8"));
    } catch {
      return;
    }
    const items = Array.isArray(raw) ? raw : (raw as { subscriptions?: unknown[] })?.subscriptions;
    if (!Array.isArray(items)) return;
    for (const item of items) {
      const record = jsonRecord(item);
      if (record) this.subscriptions.set(record.id, record);
    }
  }

  list(): PushSubscriptionRecord[] {
    this.ensureLoaded();
    return [...this.subscriptions.values()].sort((a, b) => a.createdAt - b.createdAt);
  }

  get(id: string): PushSubscriptionRecord | undefined {
    this.ensureLoaded();
    return this.subscriptions.get(id);
  }

  /** Upsert by endpoint: the same browser install re-subscribing updates in place. */
  upsert(subscription: {
    endpoint: string;
    keys: { p256dh: string; auth: string };
    deviceId?: string;
  }): PushSubscriptionRecord {
    this.ensureLoaded();
    const id = subscriptionId(subscription.endpoint);
    const at = this.now();
    const previous = this.subscriptions.get(id);
    const record: PushSubscriptionRecord = {
      id,
      endpoint: subscription.endpoint,
      keys: subscription.keys,
      ...(subscription.deviceId
        ? { deviceId: subscription.deviceId }
        : previous?.deviceId
          ? { deviceId: previous.deviceId }
          : {}),
      // #99: a re-subscribe keeps the install's per-thread choices; a fresh
      // install starts from the defaults (mode "all", empty sets, ON toggle).
      mode: previous?.mode ?? "all",
      threads: previous?.threads ?? [],
      muted: previous?.muted ?? [],
      autoSubscribe: previous?.autoSubscribe ?? true,
      createdAt: previous?.createdAt ?? at,
      updatedAt: at,
    };
    this.subscriptions.set(id, record);
    this.persist();
    return record;
  }

  delete(id: string): boolean {
    this.ensureLoaded();
    if (!this.subscriptions.delete(id)) return false;
    this.persist();
    return true;
  }

  /** Drop a dead subscription after a 410 from the push service. */
  prune(id: string): void {
    if (this.subscriptions.delete(id)) this.persist();
  }

  /** #99: switch the install between "all conversations" and "selected". */
  setMode(id: string, mode: PushSubscriptionMode): PushSubscriptionRecord | undefined {
    return this.mutate(id, (record) => ({ ...record, mode }));
  }

  /** #99: turn the global auto-subscribe toggle (per install) on or off. */
  setAutoSubscribe(id: string, enabled: boolean): PushSubscriptionRecord | undefined {
    return this.mutate(id, (record) => ({ ...record, autoSubscribe: enabled }));
  }

  /** #99: subscribe / unsubscribe / mute / unmute one conversation. */
  applyThreadAction(
    id: string,
    key: string,
    action: ThreadAction,
  ): PushSubscriptionRecord | undefined {
    return this.mutate(id, (record) => threadAction(record, key, action));
  }

  /** #99: apply the auto-subscribe rule after a message was sent in `key`. */
  applyAutoSubscribe(id: string, key: string): PushSubscriptionRecord | undefined {
    return this.mutate(id, (record) => autoSubscribeThread(record, key));
  }

  private mutate(
    id: string,
    change: (record: PushSubscriptionRecord) => PushSubscriptionRecord,
  ): PushSubscriptionRecord | undefined {
    this.ensureLoaded();
    const record = this.subscriptions.get(id);
    if (!record) return undefined;
    const next = { ...change(record), updatedAt: this.now() };
    this.subscriptions.set(id, next);
    this.persist();
    return next;
  }

  private ensureLoaded() {
    if (!this.loaded) this.load();
  }

  /** Atomic write-through: temp file + rename, 0o600 like every other secret. */
  private persist(): void {
    try {
      mkdirSync(dirname(this.file), { recursive: true, mode: 0o700 });
      const temp = `${this.file}.${randomUUID()}.tmp`;
      writeFileSync(temp, JSON.stringify([...this.subscriptions.values()], null, 2), {
        mode: 0o600,
      });
      renameSync(temp, this.file);
    } catch (e) {
      // Persistence is best-effort; the in-memory store keeps working.
      if (process.env.NODE_ENV !== "test")
        console.warn(`[Fleet hub] push subscription persistence failed: ${(e as Error).message}`);
    }
  }
}
