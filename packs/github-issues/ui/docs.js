// Document-read helper for the GitHub panel (issue #200): a small, testable
// store + fetch logic so the custom element only renders. The private-field
// bug (assigning this["#overview"] instead of the private field) is avoided by
// keeping document values in this store, which the element reads explicitly.
export const OVERVIEW_KIND = "fleet-project-github-issues.github-overview";
export const DETAIL_KIND = "fleet-project-github-issues.github-detail";

const shortKind = (kind) => String(kind).split(".").pop();

/** Parse a `GET .../docs/:kind` response body into the document value. */
export function parseDocResponse(kind, result) {
  if (!result || typeof result !== "object" || Array.isArray(result)) throw new Error("Malformed document response");
  if (result.kind !== kind) throw new Error(`Response kind mismatch (expected ${kind})`);
  if (!Object.hasOwn(result, "value")) throw new Error(`Response is missing a value for ${kind}`);
  return result.value;
}

/**
 * Store for the panel's document state. Overview errors are top level; detail
 * errors are scoped to the detail view so a detail failure cannot blank an
 * otherwise healthy overview.
 */
export function createDocsStore() {
  return {
    overview: null,
    detail: null,
    error: "",
    detailError: "",

    apply(kind, value) {
      if (kind === OVERVIEW_KIND) { this.overview = value; this.error = ""; }
      else if (kind === DETAIL_KIND) { this.detail = value; this.detailError = ""; }
      else throw new Error(`Unknown document kind: ${kind}`);
    },

    fail(kind, message) {
      if (kind === OVERVIEW_KIND) this.error = `${shortKind(kind)} unavailable: ${message}`;
      else this.detailError = `${shortKind(kind)} unavailable: ${message}`;
    },

    missingSelection() { this.error = "Select an agent to view its GitHub panel."; },
  };
}

/** Read one document over HTTP and apply it to the store. */
export async function readDoc(store, kind, fetchImpl, url, options = {}) {
  let response;
  try {
    response = await fetchImpl(url, { credentials: "same-origin", ...options });
  } catch (error) {
    if (options.signal?.aborted || error?.name === "AbortError") return false;
    store.fail(kind, error?.message ?? String(error));
    return false;
  }
  try {
    const result = await response.json();
    if (!response.ok) throw new Error(result?.error?.message ?? `HTTP ${response.status}`);
    store.apply(kind, parseDocResponse(kind, result));
  } catch (error) {
    store.fail(kind, error?.message ?? String(error));
    return false;
  }
  return true;
}
