/** Only whole JSON values are accepted. Never interpret strings recursively. */
export function parseJson(text: string): { value: unknown } | undefined {
  try {
    return { value: JSON.parse(text) };
  } catch {
    return undefined;
  }
}
export function jsonTokens(text: string) {
  return text
    .split(/("(?:\\.|[^"\\])*"|\btrue\b|\bfalse\b|\bnull\b|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)/g)
    .map((text, i, parts) => ({
      text,
      type: !(i % 2) ? "punctuation" : text.startsWith('"') ? (/^\s*:/.test(parts[i + 1] ?? "") ? "key" : "string") : text === "null" ? "null" : /^(true|false)$/.test(text) ? "boolean" : "number",
    }));
}

/** Lexical display only; never expands or executes shell input. */
export function shellTokens(text: string) {
  return text.split(/('[^']*'|"(?:\\.|[^"\\])*"|[|&;<>]+)/g).map((text, i) => ({
    text,
    type: i % 2 ? (/^[|&;<>]/.test(text) ? "operator" : "string") : "plain",
  }));
}

/** Scan without recursion; quoted delimiters do not count toward nesting. */
export function exceedsJsonDepth(text: string, limit = 64): boolean {
  let depth = 0;
  let quoted = false;
  let escaped = false;
  for (const char of text) {
    if (quoted) {
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === '\"') quoted = false;
    } else if (char === '\"') quoted = true;
    else if (char === "[" || char === "{") {
      if (++depth > limit) return true;
    } else if (char === "]" || char === "}") depth--;
  }
  return false;
}
