import { artifactMarkdown } from "./artifact-markdown";
import type { ArtifactContext } from "./artifacts";
import DOMPurify from "dompurify";

// A rendered artifact URL belongs to one captured device/session/agent only.
const cache = new Map<string, string>();
export function markdown(text: string, context?: ArtifactContext) {
  const key = JSON.stringify([context?.deviceId, context?.sessionId, context?.agentId, text]);
  let html = cache.get(key);
  if (html === undefined) {
    html = DOMPurify.sanitize(artifactMarkdown(text, context));
    if (cache.size > 400) cache.delete(cache.keys().next().value!);
    cache.set(key, html);
  }
  return html;
}
