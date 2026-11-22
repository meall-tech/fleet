import { marked } from "marked";
import { artifactReference, type ArtifactContext } from "./artifacts";

/** Resolve parsed links/images before the caller sanitizes the rendered HTML. */
export function artifactMarkdown(text: string, context?: ArtifactContext): string {
  const tokens = marked.lexer(text);
  marked.walkTokens(tokens, (token) => {
    if (token.type === "link" || token.type === "image") {
      token.href = artifactReference(token.href, context) ?? "";
    }
  });
  return marked.parser(tokens, { async: false }) as string;
}
