// Helpers for the github-issue-create-implement chaining job: turn a
// confirmed create receipt into the implement job input. The chaining itself
// lives in backend/index.ts (task admission inside the publish→chain commit).

/** Extract the issue number from a confirmed GitHub issue URL; null otherwise. */
export function issueNumberFromReceipt(url) {
  const match = String(url ?? "").match(/^https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/issues\/(\d+)$/);
  return match ? Number(match[1]) : null;
}

/** Implement input derived from the chain's create result (auto-start per operator). */
export function chainImplementInput({ repository, instructions = "" }, issueNumber) {
  if (!Number.isSafeInteger(issueNumber) || issueNumber < 1) throw new Error("A confirmed issue number is required before starting implementation.");
  return { issue: issueNumber, repository, instructions: instructions || "Follow the issue requirements; ask about unresolved decisions." };
}

/** True when the create outcome published a fresh issue that the chain may implement. */
export function chainShouldImplement(outcome) {
  return Boolean(outcome?.published && outcome?.receipt);
}
