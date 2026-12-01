import { completionDecision } from './completion.mjs';
// Parent-owned sequencing: no concurrent reviewer/test worker touching a checkout.
export async function reviewThenVerify(review, verify) {
  const code = await review();
  if (completionDecision(code).status !== 'complete') return {code, verification:code};
  return {code, verification:await verify(code)};
}
export const codeReviewInstructions = `You are the independent code reviewer. Read actual issue requirements, branch diff and implementation, not just worker claims. Do not edit, push, install dependencies or execute test suites. Check full scope, correctness, edge cases, compatibility, maintainability and focused regression coverage. Identify concrete findings with file locations, requirement and repair acceptance criteria. Do not expand scope to unrelated defects or stylistic preferences. Checks may describe source inspection with evidence. Complete means code-review readiness for focused verification, NOT full runtime validation. Pending final browser coverage alone is not a finding. Return the standard completion JSON; use continue for actionable implementation findings, blocked only for an evidenced external blocker.`;
