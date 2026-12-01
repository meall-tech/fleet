// Prompt changes are opt-in via the admission checkpoint: replayed workers keep
// the exact creation specification bound to their stable keys.
export function syncPrompt(key, enabled) {
  if (!enabled) return '';
  if (key === 'implementation' || key.startsWith('implementation-followup-')) return `FIRST, before issue edits or tests, synchronize this issue branch with the latest origin/main: inspect status and any in-progress merge, preserve existing work, run git fetch origin main, then git merge --no-edit origin/main. Merge main INTO the issue branch only; never merge a PR, modify main, rebase published commits, reset/discard changes, or force-push. Resolve every merge conflict by understanding both changes, stage only resolved files and finish the merge commit. If a safe resolution needs an operator decision, stop with conflicted files, evidence and the exact question; never claim completion. Reinstall affected dependencies from their lockfiles after synchronization and run relevant regression checks. Report the fetched main SHA and git merge-base --is-ancestor origin/main HEAD result. Then implement the issue.\n`;
  if (key.startsWith('completion-review-')) return `Verify that the implementation report includes the main synchronization SHA and that git merge-base --is-ancestor origin/main HEAD passes, with no unresolved merge entries or pending MERGE_HEAD. Missing synchronization/conflicts mean incomplete, never complete. Do not fetch or merge as a read-only verifier.\n`;
  return '';
}
