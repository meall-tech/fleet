# fleet-swarm

The DeepSeek swarm, done the Fleet way — with **no GitHub involvement**. One durable
job and a live panel:

- **swarm** (job): Divide → Research → Synthesize → Publish. A planner worker divides
  the problem into `count` briefs (default 8, max 20), each assigned a mandatory
  diversity lens (prior art, feasibility, security, performance/cost, UX,
  counterargument, adjacent field, tooling) so genuine dissent cannot collapse into
  paraphrases. All researchers run concurrently as task-owned subagents with stable
  replay-safe keys; a partial swarm **degrades with an honest notice**, it does not fail
  silently (a fully failed swarm fails the run). One strong-reader synthesis worker
  reads every full report alongside the original problem, preserves contrary findings
  under "Preserved dissent", and the report is saved in the job result **and** published
  as a text artifact so TUI users get it too.
- **Swarm board** (panel): live per-researcher status (focus + lens + running/done/lost),
  degradation notice, headline, takeaways and a link to the published report. Reads the
  session-scoped `fleet-swarm.board` document every 3 seconds; it runs no jobs itself.

Inputs: `problem` (required), `count`, `model` (optional per-run model id for the
workers; empty inherits the session model).

Researchers are read-only by instruction with hang-prevention ceilings; the backend
itself performs no network calls, runs no processes and never writes to the workspace.

Run from chat or TUI with `/jobs run swarm`. Scope tracked in meall-tech/fleet#209.
