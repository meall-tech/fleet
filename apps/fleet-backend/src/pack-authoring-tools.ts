import { arr, bool, obj, opt, str } from "@earendil-works/pi-schema";
import { defineTool } from "@earendil-works/pi-durable";
import type { PackWorkflow } from "./pack-workflow.js";

/** Permanent core tools. Approval is deliberately available only to operator APIs. */
export function createPackAuthoringTools(workflow: PackWorkflow, sessionId: string) {
  return [
    defineTool({
      name: "pack_authoring_guide",
      description: "Read Fleet's public pack SDK guide: task-owned subagents, persistent named agents, independent sessions, messaging/history, durable jobs, custom Web UI panels and native Fleet styling. Includes installed sources, build/validation and reviewed upgrades. Public pi-durable APIs are supported; do not mistake private core helpers for the only implementation. Panels register through manifest/module; TUI has no browser modules.",
      parameters: obj({}),
      replay: "safe",
      execute: async () => ({ output: [{ type: "text", text: await workflow.guide() }] }),
    }),
    defineTool({
      name: "validate_pack",
      description: "Validate an actual workspace ZIP. Fleet generates static compatibility evidence and, by default, runs a disposable Docker real-core smoke probe without host secrets, home, socket or network. Reports not-run honestly when unavailable. Never imports the candidate in production.",
      parameters: obj({ path: str(), runtime: opt(bool()) }),
      replay: "safe",
      execute: async (args, api) => ({ output: [{ type: "text", text: JSON.stringify(await workflow.validate(args.path, { sessionId, agentId: String(api.conversationId) }, args.runtime !== false)) }] }),
    }),
    defineTool({
      name: "request_pack_install",
      description: "Stage the exact ZIP by SHA256 and post a persistent human review card in this chat. Supports reviewed upgrades of an installed pack; approval is still required and does NOT happen here. Specify activation and exact optional extension IDs for this agent. Replay returns the same proposal. Explain access and any runtime not-run report, then wait for operator decision.",
      parameters: obj({ path: str(), activate: bool(), extensions: opt(arr(str())), runtimeValidation: opt(bool()) }),
      replay: "safe",
      execute: async (args, api) => {
        const proposal = await workflow.propose(args, { sessionId, agentId: String(api.conversationId) }, `pack-proposal:${sessionId}:${api.conversationId}:${api.taskId}`);
        return { output: [{ type: "text", text: JSON.stringify(proposal) }] };
      },
    }),
    defineTool({
      name: "pack_status",
      description: "Read authoritative persisted pack proposal status for this agent. Agent-supplied claims are never validation evidence. There is no agent approval tool.",
      parameters: obj({ proposal_id: opt(str()) }),
      replay: "safe",
      execute: async (args, api) => {
        const target = { sessionId, agentId: String(api.conversationId) };
        return { output: [{ type: "text", text: JSON.stringify(args.proposal_id ? workflow.get(args.proposal_id, target) : workflow.list(target)) }] };
      },
    }),
  ];
}
