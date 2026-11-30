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
    .map((text, i) => ({
      text,
      type: i % 2 ? (text.startsWith('"') ? "string" : "literal") : "punctuation",
    }));
}

/** Lexical display only; never expands or executes shell input. */
export function shellTokens(text: string) {
  return text
    .split(/('[^']*'|"(?:\\.|[^"\\])*"|[|&;<>]+)/g)
    .map((text, i) => ({
      text,
      type: i % 2 ? (/^[|&;<>]/.test(text) ? "operator" : "string") : "plain",
    }));
}
