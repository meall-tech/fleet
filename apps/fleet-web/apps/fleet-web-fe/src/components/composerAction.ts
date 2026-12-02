/** Single foreground action; draft submission always takes precedence over abort. */
export function composerAction(state: {
  draft: string; busy: boolean; pending: boolean; interrupting: boolean;
  ready: boolean; online: boolean;
}): { kind: 'send' | 'abort'; disabled: boolean } {
  const hasDraft = !!state.draft.trim();
  if (state.busy && !hasDraft) return { kind: 'abort', disabled: state.interrupting };
  return { kind: 'send', disabled: !hasDraft || state.pending || !state.ready || !state.online };
}
