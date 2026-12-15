export function workerTitle(stage, input) {
  const clean = value => String(value ?? '').replace(/[\p{Cc}\p{Cf}\p{Cs}]/gu, ' ').replace(/\s+/g, ' ').trim();
  const label = {implementation: 'Implement', overlap: 'Check overlap', investigation: 'Investigate issue', notes: 'Draft release notes'}[stage] ?? (stage.startsWith('completion-review-') ? 'Verify' : stage.startsWith('implementation-followup-') ? 'Continue' : undefined) ?? 'GitHub worker';
  const context = (stage === 'implementation' || stage.startsWith('completion-review-') || stage.startsWith('implementation-followup-')) ? `#${clean(input.issue)} ${clean(input.issueTitle) || clean(input.repository)}` : clean(input.theme);
  return [...`${label}: ${context || 'Fleet'}`].slice(0, 120).join('').trim();
}
