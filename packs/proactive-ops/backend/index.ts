import { join } from "node:path";
import type { NextFunction, Request, Response, Router } from "express";
import { ProactiveOps } from "../../../apps/fleet-backend/src/proactive.js";
import { invalid } from "../../../apps/fleet-backend/src/errors.js";
import type { Store } from "../../../apps/fleet-backend/src/store.js";

type PackRequest = Request<Record<string, string>, unknown, unknown>;
type Host = { router: Router; store: Store; dataDir: string; packDir: string };
type Handler = (req: PackRequest, res: Response, next: NextFunction) => void;
const object = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
const route = (fn: (req: PackRequest, res: Response) => unknown | Promise<unknown>): Handler =>
  (req, res, next) => { void Promise.resolve(fn(req, res)).catch(next); };

export async function register(host: Host) {
  const { router, store } = host;
  const proactive = await ProactiveOps.open(store, host.dataDir, undefined, join(host.packDir, "assets/mock-repo-template"));
  router.get("/proactive/state", (_req, res) => res.json(proactive.snapshot()));
  router.get("/proactive/events", (_req, res) => {
    res.status(200).set({ "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-cache, no-transform", connection: "keep-alive", "x-accel-buffering": "no" });
    res.flushHeaders();
    const send = (event: string, value: unknown) => res.write(`event: ${event}\ndata: ${JSON.stringify(value)}\n\n`);
    send("snapshot", proactive.snapshot());
    const log = (row: unknown) => send("log", row);
    const verdict = (value: unknown) => send("verdict", value);
    const incident = (value: unknown) => send("incident", value);
    const state = () => send("snapshot", proactive.snapshot());
    proactive.on("log", log); proactive.on("verdict", verdict); proactive.on("incident", incident); proactive.on("state", state);
    const heartbeat = setInterval(() => res.write(": keep-alive\n\n"), 15_000);
    res.on("close", () => {
      clearInterval(heartbeat);
      proactive.off("log", log); proactive.off("verdict", verdict); proactive.off("incident", incident); proactive.off("state", state);
    });
  });
  router.post("/proactive/logs", route(async (req, res) => res.json(await proactive.ingest(object(req.body).entries))));
  router.patch("/packs/proactive-ops", route(async (req, res) => res.json(await proactive.activate(object(req.body).enabled))));
  router.post("/proactive/incidents/:id/decision", route(async (req, res) => {
    const body = object(req.body);
    res.json(await proactive.decide(req.params.id, body.approved, body.note));
  }));
  router.get("/proactive/incidents/:id", route(async (req, res) => res.json(proactive.incident(req.params.id))));
  router.get("/proactive/incidents/:id/review", route(async (req, res) => res.json(proactive.review(req.params.id))));
  router.post("/sessions/:s/proactive/agents", route(async (req, res) => {
    const body = object(req.body);
    if (body.kind !== "ops-desk" && body.kind !== "incident") throw invalid('kind must be "ops-desk" or "incident"');
    const incidentId = body.incidentId;
    if (body.kind === "incident" && (typeof incidentId !== "string" || !incidentId)) throw invalid("incidentId is required for incident agents");
    const row = store.resolveSession(req.params.s);
    res.json(await proactive.ensureAgent(row, body.kind === "incident" ? { kind: "incident", incidentId } : { kind: "ops-desk" }));
  }));
  router.post("/sessions/:s/proactive/incidents/:id/decision", route(async (req, res) => {
    const body = object(req.body);
    const row = store.resolveSession(req.params.s);
    res.json(await proactive.decideManaged(row, req.params.id, body.approved, body.note));
  }));
  return async () => {
    store.removeProactiveExtensions();
    await proactive.close();
  };
}
