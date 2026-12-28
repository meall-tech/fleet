import type { NextFunction, Request, Response, Router } from "express";
import type { PackDecisionInput, PackProposalInput } from "../../fleet-sdk/src/pack-workflow.js";
import { invalid } from "./errors.js";
import type { PackTarget, PackWorkflow } from "./pack-workflow.js";

type Handler = (req: Request, res: Response) => unknown | Promise<unknown>;
const route = (fn: Handler) => (req: Request, res: Response, next: NextFunction) => {
  void Promise.resolve().then(() => fn(req, res)).catch(next);
};
const id = (req: Request) => String(req.params.id);

/** Operator decisions deliberately aren't part of the agent's tool catalog. */
export function mountPackWorkflowRoutes(router: Router, workflow: PackWorkflow, target: (req: Request, res: Response) => PackTarget) {
  router.get("/packs/proposals", (_req, res) => res.json(workflow.list()));
  router.get("/packs/proposals/:id", (req, res) => res.json(workflow.get(id(req))));
  router.post("/packs/proposals/:id/decision", route(async (req, res) => {
    res.json(await workflow.decide(id(req), (req.body ?? {}) as PackDecisionInput));
  }));
  router.post("/packs/proposals/:id/cancel", route(async (req, res) => {
    const proposal = workflow.get(id(req));
    res.json(await workflow.cancel(proposal.id, proposal));
  }));

  const agent = "/sessions/:s/agents/:a";
  router.get(`${agent}/pack-authoring-guide`, route(async (req, res) => {
    const section = req.query.section;
    if (section !== undefined) {
      if (typeof section !== "string" || !section) throw invalid("section must be a non-empty section id from the guide index");
      res.json({ id: section, markdown: await workflow.guideSection(section) });
    } else res.json({ markdown: await workflow.guide() });
  }));
  router.post(`${agent}/pack-validation`, route(async (req, res) => {
    if (typeof req.body?.path !== "string" || (req.body.runtime !== undefined && typeof req.body.runtime !== "boolean"))
      throw invalid("path is required; runtime must be a boolean when supplied");
    res.json(await workflow.validate(req.body.path, target(req, res), req.body.runtime !== false));
  }));
  router.get(`${agent}/pack-proposals`, (req, res) => res.json(workflow.list(target(req, res))));
  router.post(`${agent}/pack-proposals`, route(async (req, res) => {
    const scope = target(req, res);
    const key = req.get("idempotency-key");
    if (key && key.length > 128) throw invalid("idempotency-key must be at most 128 characters");
    const proposal = await workflow.propose((req.body ?? {}) as PackProposalInput, scope,
      key ? `http-pack:${scope.sessionId}:${scope.agentId}:${key}` : undefined);
    res.status(201).json(proposal);
  }));
  router.get(`${agent}/pack-proposals/:id`, (req, res) => res.json(workflow.get(id(req), target(req, res))));
  router.post(`${agent}/pack-proposals/:id/decision`, route(async (req, res) => {
    res.json(await workflow.decide(id(req), (req.body ?? {}) as PackDecisionInput, target(req, res)));
  }));
  router.post(`${agent}/pack-proposals/:id/cancel`, route(async (req, res) => {
    res.json(await workflow.cancel(id(req), target(req, res)));
  }));
}
