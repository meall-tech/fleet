import { Type } from "@earendil-works/pi-ai";
import { defineTool } from "@earendil-works/pi-durable";
import type { Context } from "@earendil-works/chord";
import { artifactUri, type ArtifactMetadata } from "../../fleet-sdk/src/artifacts.js";

export interface ArtifactToolPublication {
  agentId: number;
  path: string;
  name?: string;
  caption?: string;
  receiptKey: string;
}
export type ArtifactPublisher = (input: ArtifactToolPublication, context: Context) => Promise<ArtifactMetadata>;

/** The adapter supplies the session, harness and effective per-agent cwd; no global paths leak into tools. */
export function createArtifactTools(publish: ArtifactPublisher) {
  return [defineTool({
    name: "publish_artifact",
    description: "Publish an immutable snapshot of a workspace file as a downloadable artifact in this conversation. Use a relative path beneath your cwd, not a private-storage or credential file. Images, PDFs, audio, video and text receive safe previews when recognized. Returns a canonical fleet-artifact: reference, never a filesystem path. Replaying this tool returns the original snapshot, even if the source changes.",
    parameters: Type.Object({ path: Type.String(), name: Type.Optional(Type.String()), caption: Type.Optional(Type.String()) }),
    replay: "safe",
    execute: async (args, api, context) => {
      const artifact = await publish({ ...args, agentId: api.conversationId, receiptKey: `publish_artifact:${api.conversationId}:${api.taskId}` }, context);
      return { content: [{ type: "text", text: JSON.stringify({ uri: artifactUri(artifact.id), artifact }) }] };
    },
  })];
}
