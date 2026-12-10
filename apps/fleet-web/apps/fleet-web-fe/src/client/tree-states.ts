// #121: the tree's presentation state. The Fleet tree must never show the
// "genuinely empty" guidance while it is still waiting for the first network
// frame — that wait gets its own state so operators can tell "fetching" from
// "no devices configured".
export type NetworkTreeState = "loading" | "empty" | "ready";

export function networkTreeState(input: {
  rowCount: number;
  networkReady: boolean;
}): NetworkTreeState {
  if (input.rowCount > 0) return "ready";
  return input.networkReady ? "empty" : "loading";
}
