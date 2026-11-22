import assert from "node:assert/strict";
import { test } from "node:test";
import { artifactUri, parseArtifactUri, isArtifactMetadata, type ArtifactMetadata } from "../src/artifacts.js";
import type { WireEntry, WireImage, WireAssistantMessage } from "../src/api.js";
import { DpiClient } from "../src/client.js";
import { toTranscript, toMarkdown } from "../src/transcript.js";

const artifact: ArtifactMetadata = {
  version: 1, id: "ab".repeat(16), sessionId: "session", agentId: 1,
  name: "report.pdf", mimeType: "application/pdf", size: 5, sha256: "ab".repeat(32),
  createdAt: 1700000000000, presentation: "pdf",
};
const image: WireImage = { type: "image", data: "cG5n", mimeType: "image/png" };
const assistant: WireAssistantMessage = {
  role: "assistant", provider: "faux", model: "echo", stopReason: "toolUse",
  content: [{ type: "toolCall", id: "capture", name: "screenshot", arguments: {} }],
  usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
};

test("canonical artifact references reject URLs, paths, query strings and invalid metadata", () => {
  assert.equal(parseArtifactUri(artifactUri(artifact.id)), artifact.id);
  for (const uri of ["/private/file", "https://example.test/file", `fleet-artifact:${artifact.id}?token=secret`, "fleet-artifact:../file"])
    assert.equal(parseArtifactUri(uri), undefined);
  assert.equal(isArtifactMetadata(artifact), true);
  assert.equal(isArtifactMetadata({ ...artifact, agentId: 0 }), false);
  assert.equal(isArtifactMetadata({ ...artifact, mimeType: "text/plain\r\nX-Injected: yes" }), false);
  assert.equal(isArtifactMetadata({ ...artifact, size: Infinity }), false);
});

test("transcript preserves wire images on users, matched and orphan tool results and normalizes artifacts", () => {
  const entries: WireEntry[] = [
    { id: 1, conversationId: 1, kind: "pi.user", model: [{ role: "user", content: [{ type: "text", text: "Look" }, image] }] },
    { id: 2, conversationId: 1, kind: "pi.assistant", model: [assistant] },
    { id: 3, conversationId: 1, kind: "pi.tool-result", model: [{ role: "toolResult", toolCallId: "capture", toolName: "screenshot", content: [image], isError: false }] },
    { id: 4, conversationId: 1, kind: "pi.tool-result", model: [{ role: "toolResult", toolCallId: "orphan", toolName: "screenshot", content: [{ type: "text", text: "orphan" }, image], isError: false }] },
    { id: 5, conversationId: 1, kind: "fleet.artifact", data: { version: 1, artifact, text: "Finished report" } },
  ];
  const items = toTranscript(entries);
  const user = items.find((item) => item.kind === "user");
  assert.equal(user?.text, "Look"); assert.deepEqual(user?.images, [image]);
  const reply = items.find((item) => item.kind === "assistant");
  const tool = reply?.blocks.find((block) => block.type === "tool");
  assert.deepEqual(tool?.call.images, [image]); assert.equal(tool?.call.resultEntryId, 3);
  const orphan = items.find((item) => item.kind === "tool-result");
  assert.equal(orphan?.text, "orphan"); assert.deepEqual(orphan?.images, [image]);
  assert.deepEqual(items.find((item) => item.kind === "artifact"), { kind: "artifact", id: 5, artifact, text: "Finished report" });
  assert.match(toMarkdown(items), new RegExp(`\\[report.pdf\\]\\(fleet-artifact:${artifact.id}\\)`));
  assert.equal(items.some((item) => item.id === 3), false);
});

test("artifact SDK keeps authorization in headers and exposes an unbuffered cancellable binary Response", async () => {
  const fetchOriginal = globalThis.fetch;
  const requests: { url: string; init?: RequestInit }[] = [];
  let cancelled = false;
  globalThis.fetch = async (input, init) => {
    requests.push({ url: String(input), init });
    if (String(input).endsWith(`/artifacts/${artifact.id}`)) return Response.json(artifact);
    return new Response(new ReadableStream<Uint8Array>({
      start(controller) { controller.enqueue(new Uint8Array([0, 255, 1])); },
      cancel() { cancelled = true; },
    }), { status: 206, headers: { "content-type": "application/octet-stream" } });
  };
  try {
    const agent = new DpiClient("https://fleet.example/", "device-secret").agent("session/name", "agent name");
    assert.deepEqual(await agent.artifact(artifact.id), artifact);
    assert.equal(agent.artifactContentUrl(artifact.id, { download: true }), `https://fleet.example/v1/sessions/session%2Fname/agents/agent%20name/artifacts/${artifact.id}/content?download=1`);
    assert.equal(agent.artifactContentUrl(artifact.id).includes("device-secret"), false);
    const abort = new AbortController();
    const response = await agent.openArtifact(artifact.id, { range: "bytes=0-2", ifRange: '"etag"', signal: abort.signal });
    assert.equal(response.status, 206);
    const reader = response.body!.getReader();
    assert.deepEqual((await reader.read()).value, new Uint8Array([0, 255, 1]));
    await reader.cancel(); assert.equal(cancelled, true);
    const request = requests[1]!;
    const headers = new Headers(request.init?.headers);
    assert.equal(headers.get("authorization"), "Bearer device-secret");
    assert.equal(headers.get("x-fleet-token"), "device-secret");
    assert.equal(headers.get("range"), "bytes=0-2"); assert.equal(headers.get("if-range"), '"etag"');
    assert.equal(headers.has("content-type"), false);
    assert.equal(request.init?.signal, abort.signal);
    assert.equal(request.init?.redirect, "error");
    await (await agent.openArtifact(artifact.id, { method: "HEAD", download: true })).body?.cancel();
    assert.equal(requests[2]?.init?.method, "HEAD"); assert.match(requests[2]!.url, /\?download=1$/);
    assert.throws(() => agent.artifactContentUrl("../secret"), /Invalid artifact id/);
  } finally { globalThis.fetch = fetchOriginal; }
});
