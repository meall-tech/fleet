// Parameter presentation for durable job cards: JSON string values are pretty-printed like the #41
// structured JSON presentation, and inline card values are capped so no parameter can expand the card.
// Values are only displayed; the run's original input object passes through untouched.
import { parseJson } from "./jsonPresentation";

/** Inline card truncation limit per value, applied after pretty-printing. */
export const JOB_PARAM_INLINE_LIMIT = 120;

/** Display text for one parameter value: JSON strings pretty-printed, other primitives via String(). */
export function prettyParamText(value: unknown): string {
  if (typeof value === "string") {
    const parsed = parseJson(value);
    return parsed ? JSON.stringify(parsed.value, null, 2) : value;
  }
  return String(value);
}

/** Inline card display: whitespace collapsed to single spaces, capped at the limit with a `…` indicator. */
export function inlineParamText(
  value: unknown,
  limit = JOB_PARAM_INLINE_LIMIT,
): { text: string; truncated: boolean } {
  const compact = prettyParamText(value).replace(/\s+/g, " ").trim();
  return compact.length > limit
    ? { text: `${compact.slice(0, limit)}…`, truncated: true }
    : { text: compact, truncated: false };
}
