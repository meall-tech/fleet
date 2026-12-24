import type { Context } from "@earendil-works/chord/context";
import type { NextFunction, Request, Response } from "express";
import type { PackHost, PackRuntime } from "../../../apps/fleet-sdk/src/node/pack-host.js";
import { FleetWatcher } from "./watcher.js";
import { invalid } from "./errors.js";

type PackRequest = Request<Record<string, string>, unknown, unknown>;
type Handler = (req: PackRequest, res: Response, next: NextFunction) => void;
const object = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
const route = (fn: (req: PackRequest, res: Response) => unknown | Promise<unknown>): Handler =>
  (req, res, next) => { void Promise.resolve().then(() => fn(req, res)).catch(next); };

export async function register(host: PackHost, context: Context): Promise<PackRuntime> {
  const proactive = await FleetWatcher.open(host);
  const streams = new Set<Response>();
  const notify = () => host.events.notify();
  proactive.on("log", notify);
  proactive.on("verdict", notify);
  proactive.on("incident", notify);
  proactive.on("state", notify);
  // These reads and explicit human decisions must survive the active -> draining transition.
  const recovery = host.recoveryRouter;
  recovery.get("/proactive/state", (_req, res) => res.json(proactive.snapshot()));
  recovery.get("/proactive/events", (_req, res) => {
    streams.add(res);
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
    heartbeat.unref();
    res.on("close", () => {
      streams.delete(res);
      clearInterval(heartbeat);
      proactive.off("log", log); proactive.off("verdict", verdict); proactive.off("incident", incident); proactive.off("state", state);
    });
  });
  recovery.post("/proactive/incidents/:id/decision", route(async (req, res) => {
    const body = object(req.body);
    res.json(await proactive.decide(req.params.id, body.approved, body.note));
  }));
  recovery.get("/proactive/incidents/:id", route(async (req, res) => res.json(proactive.incident(req.params.id))));
  recovery.get("/proactive/incidents/:id/review", route(async (req, res) => res.json(proactive.review(req.params.id))));
  recovery.get("/watcher/settings", (_req, res) => res.json({ settings: proactive.getSettings(), pendingStreamCommand: proactive.pendingStreamCommand() }));
  recovery.post("/watcher/settings", route(async (req, res) => res.json(proactive.applySettings(req.body))));
  recovery.post("/watcher/settings/pending/decision", route(async (req, res) => {
    const body = object(req.body);
    res.json(proactive.decidePendingStreamCommand(body.approved, body.note));
  }));
  recovery.post("/sessions/:s/proactive/incidents/:id/decision", route(async (req, res) => {
    const body = object(req.body);
    const session = await host.sessions.resolve(req.params.s, context);
    res.json(await proactive.decideManaged(session, req.params.id, body.approved, body.note));
  }));
  host.router.post("/proactive/logs", route(async (req, res) => res.json(await proactive.ingest(object(req.body).entries))));
  host.router.patch("/packs/watcher", route(async (req, res) => res.json(await proactive.activate(object(req.body).enabled))));
  host.router.post("/sessions/:s/proactive/agents", route(async (req, res) => {
    const body = object(req.body);
    if (body.kind !== "ops-desk" && body.kind !== "incident") throw invalid('kind must be "ops-desk" or "incident"');
    const incidentId = body.incidentId;
    if (body.kind === "incident" && (typeof incidentId !== "string" || !incidentId)) throw invalid("incidentId is required for incident agents");
    const session = await host.sessions.resolve(req.params.s, context);
    res.json(await proactive.ensureAgent(session, body.kind === "incident" ? { kind: "incident", incidentId: incidentId as string } : { kind: "ops-desk" }));
  }));
  return {
    session: async (session) => proactive.contributions(session),
    ready: async (session) => proactive.ready(session),
    quiesce: async () => proactive.quiesce(),
    dispose: async () => {
      for (const response of streams) response.end();
      streams.clear();
      await proactive.close();
      proactive.removeAllListeners();
    },
  };
}
