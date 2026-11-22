import { Type } from "@earendil-works/pi-schema";
import { defineTool } from "@earendil-works/pi-durable";
import type { PackWorkflow } from "./pack-workflow.js";

/** Permanent core tools. Approval is deliberately available only to operator APIs. */
export function createPackAuthoringTools(workflow: PackWorkflow, sessionId: string) {
  return [
    defineTool({
      name: "pack_authoring_guide",
      description: "Read Fleet's shipped pack authoring guide, public SDK examples, build/validation commands and review process. Read before implementing a capability pack.",
      parameters: Type.Object({}),
      replay: "safe",
      execute: async () => ({ content: [{ type: "text", text: await workflow.guide() }] }),
    }),
    defineTool({
      name: "validate_pack",
      description: "Validate an actual workspace ZIP. Fleet generates static compatibility evidence and, by default, runs a disposable Docker real-core smoke probe without host secrets, home, socket or network. Reports not-run honestly when unavailable. Never imports the candidate in production.",
      parameters: Type.Object({ path: Type.String(), runtime: Type.Optional(Type.Boolean()) }),
      replay: "safe",
      execute: async (args, api) => ({ content: [{ type: "text", text: JSON.stringify(await workflow.validate(args.path, { sessionId, agentId: String(api.conversationId) }, args.runtime !== false)) }] }),
    }),
    defineTool({
      name: "request_pack_install",
      description: "Stage the exact ZIP by SHA256 and post a persistent human review card in this chat. Does NOT approve, install or activate. Specify activation and the exact optional extension IDs for this agent. Replay returns the same proposal. Explain access and any runtime not-run report to the user, then wait for an operator decision.",
      parameters: Type.Object({ path: Type.String(), activate: Type.Boolean(), extensions: Type.Optional(Type.Array(Type.String())), runtimeValidation: Type.Optional(Type.Boolean()) }),
      replay: "safe",
      execute: async (args, api) => {
        const proposal = await workflow.propose(args, { sessionId, agentId: String(api.conversationId) }, `pack-proposal:${sessionId}:${api.conversationId}:${api.taskId}`);
        return { content: [{ type: "text", text: JSON.stringify(proposal) }] };
      },
    }),
    defineTool({
      name: "pack_status",
      description: "Read authoritative persisted pack proposal status for this agent. Agent-supplied claims are never validation evidence. There is no agent approval tool.",
      parameters: Type.Object({ proposal_id: Type.Optional(Type.String()) }),
      replay: "safe",
      execute: async (args, api) => {
        const target = { sessionId, agentId: String(api.conversationId) };
        return { content: [{ type: "text", text: JSON.stringify(args.proposal_id ? workflow.get(args.proposal_id, target) : workflow.list(target)) }] };
      },
    }),
  ];
}
