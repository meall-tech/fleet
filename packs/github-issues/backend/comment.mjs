// Panel comment posting (github-comment job): verify → dedupe → post → confirm.
// Reuses the marker/receipt-recovery pattern from the implementation comment
// flow, with a stable per-click idempotency key supplied by the panel.

export const COMMENT_BODY_LIMIT = 58000;

/** Stable marker embedding the panel idempotency key. */
export const commentMarker = (key) => `<!-- fleet-panel-comment:${key} -->`;

/** Body plus marker, capped so GitHub accepts the comment. */
export function commentBody(body, key) {
  const text = String(body ?? "").trim();
  if (!text) throw new Error("Comment body must not be empty.");
  const marker = commentMarker(key);
  return `${text.slice(0, COMMENT_BODY_LIMIT - marker.length - 2)}\n\n${marker}`;
}

export function findComment(comments, marker) {
  return (Array.isArray(comments) ? comments : []).find(comment => comment?.body?.includes(marker));
}

const validRepo = (repo) => typeof repo === "string" && /^[a-z0-9][a-z0-9-]*\/[a-z0-9_.-]+$/.test(repo) && !/\/\.{1,2}$/.test(repo);
const validKey = (key) => typeof key === "string" && /^[A-Za-z0-9_-]{8,128}$/.test(key);

/** Validate the job inputs before any GitHub write. */
export function validateCommentInput({ repository, number, body, idempotencyKey }) {
  if (!validRepo(repository)) throw new Error("Provide a GitHub owner/repo.");
  if (!Number.isSafeInteger(number) || number < 1) throw new Error("Provide an issue or pull request number.");
  if (!body || !String(body).trim()) throw new Error("Comment body must not be empty.");
  if (!validKey(idempotencyKey)) throw new Error("Provide a fresh idempotency key (8–128 characters).");
}

/**
 * Post one panel comment against a mocked-or-real `gh` call function:
 * 1. verify the target exists and is open;
 * 2. check for an existing marker (duplicate click) and skip;
 * 3. POST the comment;
 * 4. confirm by reading the comment list and return the confirmed URL.
 * Returns {posted:boolean, url:string}.
 */
export async function postPanelComment(call, { repository, number, body, idempotencyKey }) {
  validateCommentInput({ repository, number, body, idempotencyKey });
  const endpoint = `repos/${repository}/issues/${number}`;
  const marker = commentMarker(idempotencyKey);
  const target = await call(["api", "--hostname", "github.com", endpoint]);
  if (!target || typeof target !== "object" || target.message) throw new Error(`GitHub item #${number} was not found in ${repository}.`);
  if (target.state !== "open") throw new Error(`#${number} is not open; comments are only posted to open items.`);

  const existing = findComment(await readComments(call, endpoint), marker);
  if (existing) return { posted: false, url: existing.html_url ?? "" };

  let postError;
  try {
    await call(["api", "--hostname", "github.com", "--method", "POST", `${endpoint}/comments`, "-f", `body=${commentBody(body, idempotencyKey)}`]);
  } catch (error) {
    postError = error; // fall through to the receipt-recovery read below
  }
  // Receipt recovery: the POST may have succeeded while its response failed.
  const confirmed = findComment(await readComments(call, endpoint), marker);
  if (confirmed) return { posted: true, url: confirmed.html_url ?? "" };
  if (postError) throw new Error(`The comment could not be confirmed after posting; check GitHub before retrying (${postError.message}).`);
  throw new Error("The comment could not be confirmed; check GitHub before retrying.");
}

const readComments = async (call, endpoint) => call(["api", "--hostname", "github.com", `${endpoint}/comments?per_page=100`]);
