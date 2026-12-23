# Files and media

A file on a core is not a file on your laptop. An agent must publish it before a remote client can display or download it.

Fleet calls these published files **artifacts**. They are private, immutable copies with an ID, filename, detected content type, byte count and SHA-256 hash. The file stays on the core; clients fetch it through the authenticated connection they already use.

## Ask an agent to publish a file

For example:

> Create a chart, save it in this workspace, and publish the image so I can see it here.

The core tool is:

```json
{
  "path": "output/chart.png",
  "name": "chart.png",
  "caption": "Requests per day"
}
```

The agent passes this object to `publish_artifact`. Paths are resolved against that agent's configured working directory, not your client computer. Publication copies the bytes before adding the attachment to the conversation.

The tool returns a reference such as `fleet-artifact:0123456789abcdef0123456789abcdef`. Agents can use that reference in Markdown:

```markdown
![Requests per day](fleet-artifact:0123456789abcdef0123456789abcdef)
[Download the chart](fleet-artifact:0123456789abcdef0123456789abcdef)
```

A bare `/workspace/output/chart.png` or `file:///workspace/output/chart.png` is not a remote attachment. Fleet does not turn arbitrary paths into public URLs.

## Ask an agent to read a report

Agents can call `read_artifact` with the published reference, including a reference returned by a durable job:

```json
{"uri": "fleet-artifact:0123456789abcdef0123456789abcdef"}
```

It reads the immutable copy on the core, not the original workspace file. Text, JSON, CSV and code are supported. The default page is 32 KiB; `maxBytes` can be 4–65,536 bytes. If `nextOffset` is not null, pass it as `offset` to read the next page without splitting UTF-8 characters. Agents should read enough pages to support their summary rather than treating the first page as the whole report.

The tool is read-only and uses the same conversation and fork visibility checks as downloads. A reference alone grants no access. Binary images, video, audio and PDFs remain viewable/downloadable through clients; this tool does not extract their contents or execute documents.

## What each client can display

| File | Web UI | TUI |
|---|---|---|
| PNG, JPEG, GIF, WebP | Responsive image preview, open and download | Inline raster image on a supported terminal; otherwise save/open |
| Video, including MP4 and WebM | Native controls and seeking; browser codec support applies | Save and open with a local application |
| Audio, including MP3, WAV, Ogg and M4A | Native controls; browser codec support applies | Save and open locally |
| PDF | Explicit browser viewer, open and download | Save and open locally |
| UTF-8 text, code, JSON, CSV and Markdown | Bounded escaped source preview and complete download | File details and save/open |
| HTML, SVG and XML | Escaped source; isolated non-scripted preview where offered; download | Save/open; not executed inside Fleet |
| Archives, office documents and other binary files | File details and complete download | File details and save/open |

A recognizable filename does not make a file safe to execute or preview. The core examines bytes and clients restrict preview types. Images whose dimensions cannot be checked safely, unsupported encodings and unknown formats remain downloadable.

Video/audio controls do not autoplay. PDF viewing depends on the browser's native viewer; the full download remains available if embedding is unsupported. Its response policy permits the renderer's scripts without granting same-origin access, forms, popups or top navigation. PDF scripting supported by the browser runs in its isolated document runtime, not as Web page scripts in Fleet's DOM. Other artifact types retain the non-scripted content policy. Downloading a document does not install a local viewer.

## Terminal images

Inline images depend on the terminal protocol, not just the model or Fleet configuration. Fleet uses pi-tui's image support and bounded raster conversion. Its alternate-screen layout does not support every protocol that a terminal might support in other applications.

PNG, JPEG, GIF, WebP and AVIF previews work in both checkout and standalone installations, without installing native image libraries. Previews decode only the first animation frame, accept at most 12 MiB of image bytes and 24 million decoded pixels, and fit within 1600 × 1200 pixels without enlargement. The declared image type must match the bytes; active document formats are never rasterized.

Unsupported terminals show file metadata and save/open instructions instead of pretending an image was rendered. Opening a remote artifact first downloads authenticated bytes to a private local file. Fleet does not give an external application a remote URL and assume it can supply the device token.

Image previews are fetched asynchronously. Changing device or agent cancels obsolete work, and cached images are scoped to their original connection. Large files are not loaded into the terminal preview cache simply because they appeared in history.

## Durability and visibility

Publishing creates a snapshot. Editing or deleting the source file afterwards does not change the published attachment. Publishing a new revision creates a new reference.

Artifacts survive core restart, context reset and compaction. A fork inherits references available at its fork point; it does not gain files published later or files belonging only to an unrelated sibling conversation.

Session archival retains artifact storage with the archived session data. Archived sessions are not made publicly accessible. There is no automatic expiry that silently breaks published conversation references.

Agent-level archiving is purely a visibility change: an archived agent (and the subagents it owns, hidden by cascade) keeps its transcript, tool results, receipts and published artifacts, and they are fully accessible again after unarchive.

The connection token is still device-wide authority. Conversation checks prevent accidental cross-context references; they are not a separate per-user authorization system for someone who already holds the core token.

## HTTP and SDK access

All paths require the core token. Browser clients use the hub proxy so tokens do not appear in media URLs:

```text
GET  /v1/sessions/:s/agents/:a/artifacts/:id
GET  /v1/sessions/:s/agents/:a/artifacts/:id/content
HEAD /v1/sessions/:s/agents/:a/artifacts/:id/content
GET  /v1/sessions/:s/agents/:a/artifacts/:id/content?download=1
```

Metadata is JSON. Content is a byte stream, not base64 in SSE or model context. The stream supports single byte ranges, immutable ETags and conditional range requests. A valid partial response is `206`; an unsatisfiable range is `416` with the complete file size. The hub preserves those responses, content disposition and security headers.

With an authenticated `AgentHandle`:

```ts
const metadata = await agent.artifact(id);
const response = await agent.openArtifact(id, {
  range: "bytes=0-1023",
  signal: controller.signal,
});
```

Check `response.status` before consuming the stream. `artifactContentUrl()` provides a contextual path, not a bearer capability or a public sharing link.

## Publishing from a pack

A reviewed pack can publish a generated screenshot, report or download through the public host:

```ts
const artifact = await host.artifacts.publish({
  sessionId: session.id,
  agentId: String(api.conversationId),
  bytes: pngBytes,
  name: "page.png",
  caption: "Captured page",
  receiptKey: `capture:${api.taskId}`,
}, context);
```

Use either `bytes` or `path`, not both. A stable receipt key makes interrupted publication reuse its original snapshot. The host records the conversation attachment; packs should not append a second publication event manually.

## Publication boundaries

!!! warning "Publishing is explicit, not sandboxed"

    Publication is explicit and workspace-confined: Fleet rejects traversal, symlinks, special files, known credential paths and private Fleet storage. Byte, storage, pixel and concurrency limits protect the core and clients from unbounded previews or transfers. On Linux, path components are opened through directory descriptors with no-follow semantics; other platforms have weaker parent-directory race guarantees. An already privileged shell or hostile same-user process is not sandboxed by this feature, and heuristic secret checks cannot prove a file is secret-free — review what you publish.

HTML/SVG source is never injected into the Fleet application DOM. Any offered document preview has a separate sandbox and restrictive content policy; it is not equivalent to activating a trusted pack's browser module.
