import type { RequestHandler } from "express";
import type { Store } from "./store.js";
import { invalid } from "./errors.js";

/** Replays saved responses and serializes concurrent uses of a creation key. */
export function idempotent(store: Store): RequestHandler {
  const pending = new Map<string, { route: string; done: Promise<void> }>();
  return (req, res, next) => {
    const key = req.get("idempotency-key");
    if (!key) return next();
    if (key.length > 128) return void next(invalid("Idempotency-Key too long"));
    const route = `${req.method} ${req.baseUrl}${req.path}`;
    const admit = async () => {
      for (;;) {
        const active = pending.get(key);
        if (active) {
          if (active.route !== route) throw invalid("Idempotency-Key was already used for a different request");
          await active.done;
          if (res.destroyed) return;
          continue;
        }
        const stored = store.replay(key, route);
        if (stored) {
          res.status(stored.status).set("Idempotent-Replay", "true").json(stored.body);
          return;
        }
        let resolve!: () => void;
        const done = new Promise<void>((ready) => { resolve = ready; });
        pending.set(key, { route, done });
        const release = () => {
          pending.delete(key);
          resolve();
        };
        // Do not release on client disconnect: the admitted operation may still commit.
        res.once("finish", release);
        const json = res.json.bind(res);
        res.json = (body: unknown) => {
          try {
            if (res.statusCode < 400) store.remember(key, route, res.statusCode, body);
            return json(body);
          } finally {
            res.off("finish", release);
            release();
          }
        };
        next();
        return;
      }
    };
    void admit().catch(next);
  };
}
