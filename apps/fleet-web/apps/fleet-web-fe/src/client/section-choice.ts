// Remember explicit choices even when browser storage is unavailable.
const choices = new Map<string, boolean>();
export function readSectionChoice(id: string): boolean | undefined {
  if (choices.has(id)) return choices.get(id);
  try {
    const saved = localStorage.getItem(`fleet.section.${id}`);
    if (saved === 'true' || saved === 'false') return saved === 'true';
  } catch { /* Storage is optional. */ }
  return undefined;
}
export function saveSectionChoice(id: string, value: boolean): void {
  choices.set(id, value);
  try { localStorage.setItem(`fleet.section.${id}`, String(value)); } catch { /* Session fallback above. */ }
}
