// REST v1. Every route requires the device token (see auth.ts). Session refs are a UUID or a
// unique name; agent refs are a numeric id, `main`, or a unique name.
import { Router, type Request, type Response, type NextFunction } from "express";
import type { Conversation, Harness } from "@earendil-works/pi-durable";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/chord/context";
import { agentStream, deviceStream, sessionStream } from "./streams.js";
import { bundledPackIds } from "./pack-bundle.js";
import { idempotent } from "./idempotency.js";
import { invalid } from "./errors.js";
import { DEVICE_DOC_KINDS, type SessionRow, type Store } from "./store.js";
import { mountArtifactRoutes } from "./artifact-routes.js";
import { mountPackWorkflowRoutes } from "./pack-workflow-routes.js";

type Async = (req: Request, res: Response) => Promise<unknown>;
const route = (fn: Async) => (req: Request, res: Response, next: NextFunction) => fn(req, res).catch(next);

interface Locals {
  row: SessionRow;
  h: Harness;
  c: Conversation;
}

const param = (req: Request, key: string) => String(req.params[key]);
const int = (value: unknown, name: string) => {
  const n = Number(value);
  if (!Number.isSafeInteger(n)) throw invalid(`${name} must be an integer`);
  return n;
};

export function v1(store: Store) {
  const r = Router();
  const create = idempotent(store);

  // Resolve :s and :a once per request.
  r.param("s", (req, res, next, value: string) => {
    try {
      const row = store.resolveSession(value);
      res.locals.row = row;
      next();
    } catch (e) {
      next(e);
    }
  });
  r.param("a", (req, res, next, value: string) => {
    store
      .resolveAgent(param(req, "s"), value)
      .then((resolved) => {
        Object.assign(res.locals, resolved);
        next();
      })
      .catch(next);
  });
  const L = (res: Response) => res.locals as Locals;

  // ---------------------------------------------------------- device
  r.get("/device", (_req, res) => res.json(store.deviceInfo()));
  r.post("/packs/install", route(async (req, res) => {
    if (!Buffer.isBuffer(req.body)) throw invalid("Pack archive body must be application/zip");
    // `?refresh=1` is the operator-explicit bundle refresh: replaces differing installed bytes (#166).
    const refresh = ["1", "true"].includes(String(req.query.refresh ?? "").toLowerCase());
    res.status(201).json(await refresh ? await store.packs.upgrade(req.body) : await store.packs.install(req.body));
  }));
  r.get("/packs", route(async (_req, res) => {
    let bundled: Set<string>;
    try { bundled = await bundledPackIds(); } catch { bundled = new Set(); }
    res.json(store.packs.list().map((pack) => ({ ...pack, ...(bundled.has(pack.id) ? { bundled: true } : {}) })));
  }));
  r.post("/packs/:id/activate", route(async (req, res) => {
    const id = param(req, "id");
    await store.packs.activate(id);
    await store.packWorkflow.repairReviews();
    res.json({ id, active: store.packs.isActive(id) });
  }));
  r.post("/packs/:id/deactivate", route(async (req, res) => {
    const id = param(req, "id");
    await store.packs.deactivate(id);
    res.json({ id, active: store.packs.isActive(id) });
  }));
  r.delete("/packs/:id", route(async (req, res) => {
    // `?force=1` is the operator-explicit override: stale selections on agents
    // (inherited tool groups from retired packs) are tolerated at runtime, so
    // the reference check advises but must not have the final word.
    const force = ["1", "true"].includes(String(req.query.force ?? "").toLowerCase());
    await store.packs.uninstall(param(req, "id"), force);
    res.json({ id: param(req, "id"), uninstalled: true, forced: force });
  }));
  r.get("/packs/:id/assets/*asset", route(async (req, res) => {
    const asset = Array.isArray(req.params.asset) ? req.params.asset.join("/") : String(req.params.asset ?? "");
    const body = await store.packs.asset(param(req, "id"), asset);
    res.type(asset.endsWith(".js") ? "application/javascript" : asset.endsWith(".css") ? "text/css" : "application/octet-stream");
    res.set("cache-control", "no-store").send(body);
  }));

  r.get("/tree", route(async (_req, res) => res.json(await store.tree())));
  r.get("/events", (req, res, next) => {
    try {
      deviceStream(store, req, res);
    } catch (e) {
      next(e);
    }
  });
  r.get("/fs/dirs", route(async (req, res) => res.json(await store.browse(String(req.query.path ?? "")))));
  r.get(
    "/docs/:kind",
    route(async (req, res) => {
      const kind = param(req, "kind");
      if (!DEVICE_DOC_KINDS.includes(kind)) throw invalid(`Unknown device document ${kind}`);
      res.json({ kind, ...(await store.deviceDoc(kind)) });
    }),
  );

  // ---------------------------------------------------------- sessions
  r.get("/sessions", route(async (_req, res) => res.json((await store.tree()).sessions)));
  r.get("/sessions/:s/operator-inputs", route(async (_req, res) => res.json(store.operatorInputsFor(L(res).row.id))));
  r.post("/sessions/:s/operator-inputs/:id/reply", route(async (req, res) => {
    store.replyOperatorInput(L(res).row.id, param(req, "id"), req.body?.value);
    res.status(204).end();
  }));
  r.post("/sessions/:s/operator-inputs/:id/cancel", route(async (_req, res) => {
    store.cancelOperatorInput(L(res).row.id, param(_req, "id"));
    res.status(204).end();
  }));
  r.post("/sessions", create, route(async (req, res) => res.status(201).json(await store.create(req.body ?? {}))));
  r.get("/sessions/:s", route(async (_req, res) => res.json(await store.sessionSummary(L(res).row))));
  r.patch("/sessions/:s", route(async (req, res) => res.json(await store.rename(L(res).row, req.body?.name))));
  r.get("/sessions/:s/compaction", route(async (_req, res) => res.json(store.compactionOf(L(res).row.id))));
  r.patch("/sessions/:s/compaction", route(async (req, res) => res.json(store.setCompaction(L(res).row, req.body ?? {}))));
  r.delete("/sessions/:s", route(async (_req, res) => res.json(await store.archive(L(res).row))));
  r.get("/sessions/:s/events", route(async (_req, res) => sessionStream(store, L(res).row, res)));
  r.get(
    "/sessions/:s/tasks",
    route(async (req, res) => {
      const status = String(req.query.status ?? "terminal");
      if (!["live", "terminal"].includes(status)) throw invalid("status must be live or terminal");
      const h = store.harness(L(res).row);
      if (status === "live") return res.json(await store.liveTasks(h));
      res.json(await store.tasks(h, status, Number(req.query.limit ?? 20)));
    }),
  );
  r.post(
    "/sessions/:s/tasks/:taskId/abort",
    route(async (req, res) => res.json(await store.abortTask(store.harness(L(res).row), int(req.params.taskId, "taskId")))),
  );
  r.get("/sessions/:s/inspect", route(async (_req, res) => res.json(await store.inspect(store.harness(L(res).row)))));
  r.get(
    "/sessions/:s/submissions/:id",
    route(async (req, res) => {
      const closed = new AbortController();
      res.on("close", () => closed.abort());
      res.json(
        await store.settled(
          store.harness(L(res).row),
          int(req.params.id, "submission id"),
          Math.min(Number(req.query.waitMs ?? 0) || 0, 300_000),
          closed.signal,
        ),
      );
    }),
  );

  // ---------------------------------------------------------- agents
  r.get(
    "/sessions/:s/agents",
    route(async (req, res) => {
      const filter = String(req.query.filter ?? (req.query.archived === "true" ? "archived" : "active"));
      if (!"active,archived,all".split(",").includes(filter)) throw invalid("filter must be active, archived or all");
      return res.json(await store.agents(L(res).row, filter as "active" | "archived" | "all"));
    }),
  );
  r.post(
    "/sessions/:s/agents",
    create,
    route(async (req, res) => res.status(201).json(await store.createAgent(L(res).row, req.body ?? {}))),
  );
  const a = "/sessions/:s/agents/:a";
  r.get(a, route(async (_req, res) => res.json(await store.agentDetail(L(res).row, L(res).c))));
  r.patch(
    a,
    route(async (req, res) => {
      store.setAgentName(L(res).row, L(res).c.id as number, req.body?.name);
      res.json(await store.agentSummary(L(res).row, L(res).c));
    }),
  );
  r.get(`${a}/events`, route(async (req, res) => agentStream(store, L(res), req, res)));
  r.post(`${a}/archive`, route(async (_req, res) => res.json(await store.archiveAgent(L(res).row, L(res).c))));
  r.post(`${a}/unarchive`, route(async (_req, res) => res.json(await store.unarchiveAgent(L(res).row, L(res).c))));
  r.get(
    `${a}/entries`,
    route(async (req, res) => {
      const scope = String(req.query.scope ?? "all");
      if (scope === "active") return res.json({ items: await store.activeEntries(L(res).c) });
      res.json(await store.entries(L(res).c, req.query.cursor as string | undefined, Number(req.query.limit ?? 500)));
    }),
  );
  r.get(`${a}/transcript`, route(async (req, res) => res.json(await store.transcript(L(res).c, String(req.query.format ?? "json")))));
  r.post(
    `${a}/messages`,
    route(async (req, res) => {
      const { h, c } = L(res);
      await store.assertAgentActive(L(res).row, c.id as number);
      const submission = await store.send(c, req.body ?? {});
      const waitMs = Number(req.body?.waitMs ?? 0) || 0;
      if (!waitMs) return res.status(202).json({ submissionId: submission.id, status: "queued" });
      const closed = new AbortController();
      res.on("close", () => closed.abort());
      const result = await store.settled(h, submission.id as number, waitMs, closed.signal);
      res.status(result.status === "done" || result.status === "unanswered" ? 200 : 202).json(result);
    }),
  );
  r.post(
    `${a}/continue`,
    route(async (req, res) => {
      await store.assertAgentActive(L(res).row, L(res).c.id as number);
      res.status(202).json(await store.continue(L(res).c, req.body?.requestId));
    }),
  );

  r.delete(
    `${a}/inbox/:submissionId`,
    route(async (req, res) => res.json(await store.withdraw(L(res).h, L(res).c, int(req.params.submissionId, "submissionId")))),
  );
  r.post(`${a}/abort`, route(async (req, res) => res.json(await store.abort(L(res).c, req.body?.background === true))));
  r.post(`${a}/fork`, create, route(async (req, res) => {
    await store.assertAgentActive(L(res).row, L(res).c.id as number);
    res.status(201).json(await store.fork(L(res).row, L(res).c, req.body ?? {}));
  }));
  r.get(`${a}/config`, route(async (_req, res) => res.json((await store.agentDetail(L(res).row, L(res).c)).config)));
  r.patch(`${a}/config`, route(async (req, res) => {
    await store.assertAgentActive(L(res).row, L(res).c.id as number);
    res.json(await store.configure(L(res).row, L(res).c, req.body ?? {}));
  }));
  r.get(`${a}/extensions`, route(async (_req, res) => res.json(await store.extensionsOf(L(res).row, L(res).c))));
  r.patch(`${a}/extensions`, route(async (req, res) => {
    await store.assertAgentActive(L(res).row, L(res).c.id as number);
    res.json(await store.setExtension(L(res).row, L(res).c, req.body ?? {}));
  }));
  r.patch(`${a}/packs/:pack`, route(async (req, res) => {
    await store.assertAgentActive(L(res).row, L(res).c.id as number);
    res.json(await store.setPack(L(res).row, L(res).c, param(req, "pack"), req.body?.enabled));
  }));
  r.post(`${a}/compact`, route(async (req, res) => {
    await store.assertAgentActive(L(res).row, L(res).c.id as number);
    res.json(await store.compact(L(res).c, req.body?.instructions));
  }));
  r.post(`${a}/reset`, route(async (req, res) => {
    await store.assertAgentActive(L(res).row, L(res).c.id as number);
    res.json(await store.reset(L(res).c, req.body?.note));
  }));
  r.get(
    `${a}/docs/:kind`,
    route(async (req, res) => {
      const kind = param(req, "kind");
      res.json({ kind, value: await store.agentDoc(L(res).h, L(res).c, kind) });
    }),
  );
  r.post(`${a}/state`, route(async (req, res) => {
    await store.assertAgentActive(L(res).row, L(res).c.id as number);
    res.json(await store.updateState(L(res).c, req.body ?? {}));
  }));
  r.post(`${a}/artifacts`, create, route(async (req, res) => {
    const body = req.body ?? {};
    const key = req.get("idempotency-key");
    if (!key) throw invalid("Idempotency-Key is required for artifact publication");
    if (typeof body.path !== "string" || !body.path.trim()) throw invalid("path is required");
    if (body.name !== undefined && typeof body.name !== "string") throw invalid("name must be a string");
    if (body.caption !== undefined && typeof body.caption !== "string") throw invalid("caption must be a string");
    const { row, c } = L(res);
    await store.assertAgentActive(row, c.id as number);
    res.status(201).json(await store.publishArtifact({
      sessionId: row.id, agentId: String(c.id), path: body.path, name: body.name, caption: body.caption,
      receiptKey: `http-artifact:${key}`,
    }, context));
  }));

  // --------------------------------------------------------------- durable jobs
  r.get(`${a}/jobs`, (_req, res) => res.json(store.deviceInfo().jobs ?? []));
  r.post(
    `${a}/jobs`,
    create,
    route(async (req, res) => {
      await store.assertAgentActive(L(res).row, L(res).c.id as number);
      res.status(201).json(await store.startJob(L(res).row, L(res).h, L(res).c, req.body ?? {}));
    }),
  );
  r.post(
    `${a}/jobs/:taskId/approval`,
    route(async (req, res) => {
      const taskId = int(req.params.taskId, "taskId");
      await store.assertRunActive(L(res).row, L(res).c, taskId);
      return res.json(await store.approveJob(L(res).c, taskId, req.body?.approved));
    }),
  );
  // Durable run archive: filtered listings plus idempotent archive/restore. The raw
  // demo.job-runs document stays available for history, receipts and results.
  r.get(`${a}/runs`, route(async (req, res) => {
    const filter = String(req.query.filter ?? "active");
    if (!"active,archived,all".split(",").includes(filter)) throw invalid("filter must be active, archived or all");
    return res.json(await store.runs(L(res).row, L(res).c, filter as "active" | "archived" | "all"));
  }));
  r.post(
    `${a}/runs/:runId/archive`,
    route(async (req, res) => res.json(await store.archiveRun(L(res).row, L(res).c, int(req.params.runId, "runId")))),
  );
  r.post(
    `${a}/runs/:runId/unarchive`,
    route(async (req, res) => res.json(await store.unarchiveRun(L(res).row, L(res).c, int(req.params.runId, "runId")))),
  );
  mountArtifactRoutes(r, {
    resolve(_req, res) {
      const { row, h, c } = L(res);
      return { store: store.artifactsFor(row), harness: h, sessionId: row.id, agentId: c.id as number, context };
    },
  });
  mountPackWorkflowRoutes(r, store.packWorkflow, (_req, res) => ({
    sessionId: L(res).row.id,
    agentId: String(L(res).c.id),
  }));

  r.use((req, res, next) => { void store.packs.dispatch(req, res, next); });
  return r;
}
