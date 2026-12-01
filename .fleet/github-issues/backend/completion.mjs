export const completionInstructions = `Return ONLY JSON: {"status":"complete|continue|blocked","reason":"...","scope":[{"requirement":"...","done":true}],"checks":[{"command":"...","passed":true,"evidence":"..."}],"blocker":null}. Inspect actual code against every issue requirement and execute relevant checks, not just worker claims. Complete requires nonempty full scope and passing checks. Missing work, failing tests, time/context pressure or unattempted available checks mean continue. Blocked requires blocker:{"evidence":"concrete external failure after attempts","needs":"specific external/operator action"}. Never treat an ordinary implementation problem as an external blocker.`;
export function completionDecision(text) {
  let v;
  try { v = JSON.parse(text.trim().replace(/^```(?:json)?\s*|\s*```$/g,'')); } catch { return {status:'continue',reason:'Invalid verification report; inspect and finish work.'}; }
  if (!v || typeof v !== 'object') return {status:'continue',reason:'Invalid verification report'};
  if(v.status === 'blocked' && v.blocker?.evidence?.trim() && v.blocker?.needs?.trim()) return {status:'blocked',reason:`${v.blocker.evidence}; requires ${v.blocker.needs}`};
  if(v.status === 'complete' && Array.isArray(v.scope) && v.scope.length && v.scope.every(x=>x && x.requirement && x.done === true) && Array.isArray(v.checks) && v.checks.length && v.checks.every(x=>x && x.command && x.passed === true && x.evidence)) return {status:'complete'};
  return {status:'continue',reason:v.reason || 'Incomplete scope or verification'};
}
