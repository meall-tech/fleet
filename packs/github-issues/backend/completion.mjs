export const completionInstructions = `Return ONLY JSON: {"status":"complete|continue|blocked","reason":"...","scope":[{"requirement":"...","done":true}],"checks":[{"command":"...","passed":true,"evidence":"..."}],"blocker":null}. Inspect actual code against every issue requirement and execute relevant checks, not just worker claims. Complete requires nonempty full scope and passing checks. Missing work, failing tests, time/context pressure or unattempted available checks mean continue. Blocked requires blocker:{"evidence":"concrete external failure after attempts","needs":"specific external/operator action"}. Never treat an ordinary implementation problem as an external blocker. OUTPUT FORMAT IS A HARD GATE: your final message must be exactly one JSON object and nothing else - no markdown fences around prose, no preamble sentence, no headings and no closing notes. Any prose outside the JSON makes the report invalid and wastes a verification cycle. If you also want to explain findings, put them inside "reason" or check "evidence" strings.`;

// Tolerant verdict extraction: models frequently wrap the JSON in prose, code fences,
// headings or trailing notes. Accept the last balanced {...} object in the text that
// carries a recognized "status" field; fail closed when none exists.
// Tolerant JSON extraction: models frequently wrap the JSON in prose, code fences,
// headings or trailing notes. Accept the last balanced {...} or [...] candidate in the
// text; return undefined when none parses.
export function extractJson(text) {
  const fenced = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```\s*$/, '');
  try { return JSON.parse(fenced); } catch {}
  const candidates = [];
  const stack = [];
  let inString = false, escaped = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (c === '\\') escaped = true;
      else if (c === '"') inString = false;
      continue;
    }
    if (c === '"') { inString = true; continue; }
    if (c === '{' || c === '[') stack.push({open: c, start: i});
    else if (c === '}' || c === ']') {
      const top = stack.pop();
      if (top && ((c === '}' && top.open === '{') || (c === ']' && top.open === '['))) {
        if (stack.length === 0) candidates.push(text.slice(top.start, i + 1));
      }
    }
  }
  for (let i = candidates.length - 1; i >= 0; i--) {
    try { return JSON.parse(candidates[i]); } catch {}
  }
  return undefined;
}

function extractVerdict(text) {
  const fenced = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```\s*$/, '');
  try {
    const direct = JSON.parse(fenced);
    if (direct && typeof direct === 'object') return direct;
  } catch {}
  const candidates = [];
  let depth = 0, start = -1, inString = false, escaped = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (c === '\\') escaped = true;
      else if (c === '"') inString = false;
      continue;
    }
    if (c === '"') { inString = true; continue; }
    if (c === '{') { if (depth === 0) start = i; depth++; }
    else if (c === '}') {
      if (depth > 0) { depth--; if (depth === 0 && start >= 0) { candidates.push(text.slice(start, i + 1)); start = -1; } }
    }
  }
  for (let i = candidates.length - 1; i >= 0; i--) {
    try {
      const v = JSON.parse(candidates[i]);
      if (v && typeof v === 'object' && typeof v.status === 'string') return v;
    } catch {}
  }
  return undefined;
}

export function completionDecision(text) {
  const v = typeof text === 'string' ? extractVerdict(text) : undefined;
  if (!v) return {status:'continue', reason:'Invalid verification report: the reviewer did not return the required JSON verdict. Re-request the verdict; do not redo implementation work.', unparsed:true};
  if(v.status === 'blocked' && typeof v.blocker?.evidence === 'string' && v.blocker.evidence.trim() && typeof v.blocker.needs === 'string' && v.blocker.needs.trim()) return {status:'blocked',reason:`${v.blocker.evidence}; requires ${v.blocker.needs}`};
  if(v.status === 'complete' && Array.isArray(v.scope) && v.scope.length && v.scope.every(x=>x && typeof x.requirement === 'string' && x.requirement.trim() && !!x.done) && Array.isArray(v.checks) && v.checks.length && v.checks.every(x=>x && typeof x.command === 'string' && x.command.trim() && !!x.passed && typeof x.evidence === 'string' && x.evidence.trim())) return {status:'complete'};
  return {status:'continue', reason:v.reason || 'Incomplete scope or verification'};
}
