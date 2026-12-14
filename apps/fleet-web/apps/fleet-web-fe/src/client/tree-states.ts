// #121: the tree's presentation state. The Fleet tree must never show the
// "genuinely empty" guidance while it is still waiting for the first network
// frame — that wait gets its own state so operators can tell "fetching" from
// "no devices configured".
// #152: the active-only filter gets its own state too — when the filter is on
// and the underlying tree is non-empty but matches zero agents, the sidebar
// must not claim there are "no devices": the filter simply matched nothing.
export type NetworkTreeState = "loading" | "empty" | "ready" | "activeOnlyEmpty";

export function networkTreeState(input: {
  rowCount: number;
  networkReady: boolean;
  /** True when the active-only filter is on and the unfiltered tree has content. */
  activeOnlyEmpty?: boolean;
}): NetworkTreeState {
  if (input.rowCount > 0) return "ready";
  if (input.activeOnlyEmpty) return "activeOnlyEmpty";
  return input.networkReady ? "empty" : "loading";
}
