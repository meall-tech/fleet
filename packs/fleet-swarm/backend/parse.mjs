// Tolerant JSON extraction: models wrap JSON in prose, code fences and headings.
// Accept the last balanced {...} or [...] candidate; undefined when none parses.
export function extractJson(text) {
  const fenced = String(text).trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```\s*$/, '');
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
    if (c === '{' || c === '[') stack.push({ open: c, start: i });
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

// Planner output: exactly N briefs with a mandatory diversity lens each, so
// genuine dissent cannot collapse into paraphrases of the obvious plan.
export const LENSES = ['prior art', 'feasibility', 'security and failure modes', 'performance and cost', 'user experience', 'counterargument', 'adjacent field', 'tooling and ecosystem'];

export function briefsFrom(answer, count) {
  const value = extractJson(answer);
  const raw = Array.isArray(value) ? value : value?.briefs;
  if (!Array.isArray(raw)) throw new Error('Planner did not return a valid brief list.');
  const briefs = raw
    .filter(b => b && typeof b.focus === 'string' && b.focus.trim() && typeof b.prompt === 'string' && b.prompt.trim())
    .map((b, i) => ({ focus: b.focus.trim().slice(0, 200), lens: b.lens && typeof b.lens === 'string' ? b.lens.trim().slice(0, 100) : LENSES[i % LENSES.length], prompt: b.prompt.trim().slice(0, 2000) }));
  if (briefs.length < 1 || briefs.length > count + 5) throw new Error('Planner returned no usable coverage briefs.');
  return briefs;
}

// Synthesis output: report markdown plus metadata for the board.
export function synthesisFrom(answer) {
  const value = extractJson(answer);
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Synthesis did not return a valid report.');
  if (typeof value.report !== 'string' || !value.report.trim() || value.report.length > 200000) throw new Error('Synthesis did not return a valid report.');
  const takeaways = value.takeaways ?? [];
  if (!Array.isArray(takeaways) || takeaways.some(t => typeof t !== 'string' || !t.trim() || t.length > 500)) throw new Error('Synthesis returned invalid takeaways.');
  const dissent = value.dissent ?? [];
  if (!Array.isArray(dissent) || dissent.some(d => typeof d !== 'string')) throw new Error('Synthesis returned invalid dissent.');
  return {
    report: value.report.trim(),
    headline: typeof value.headline === 'string' && value.headline.trim() ? value.headline.trim().slice(0, 200) : 'Swarm synthesis',
    takeaways: takeaways.map(t => t.trim()).slice(0, 12),
    dissent: dissent.filter(d => typeof d === 'string' && d.trim()).slice(0, 12)
  };
}
