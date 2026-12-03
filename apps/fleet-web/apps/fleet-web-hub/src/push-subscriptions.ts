// Web Push subscription persistence (#95). One small JSON store under the hub
// data directory (FLEET_HOME), keyed per browser install: a subscription's id
// is derived from its push endpoint, so a re-subscribe from the same browser
// upserts instead of duplicating.
import { createHash, randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

export interface PushSubscriptionRecord {
  /** sha256(endpoint) prefix; stable across hub restarts. */
  id: string;
  endpoint: string;
  keys: { p256dh: string; auth: string };
  /** Browser install that created the subscription (its own device id, optional). */
  deviceId?: string;
  createdAt: number;
  updatedAt: number;
}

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
    createdAt: typeof r.createdAt === "number" ? r.createdAt : 0,
    updatedAt: typeof r.updatedAt === "number" ? r.updatedAt : 0,
  };
};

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
