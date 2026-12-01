/** Invalidates in-flight publications even when an owner disappears and returns. */
export function attentionGeneration() {
  let generation = 0;
  return {
    capture: () => generation,
    invalidate: () => { generation++; },
    accepts: (captured: number) => captured === generation,
  };
}
