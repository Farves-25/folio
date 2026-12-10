/**
 * Small fuzzy matcher for the command palette.
 * Returns null when `query` is not a subsequence of `text`; higher scores are better.
 */
export function fuzzyScore(query: string, text: string): number | null {
  const q = query.toLowerCase().trim();
  if (!q) return 0;
  const t = text.toLowerCase();
  const direct = t.indexOf(q);
  if (direct >= 0) {
    const wordStart = direct === 0 || /[\s:/\-_(]/.test(t[direct - 1] ?? '');
    return 1000 - direct + (wordStart ? 200 : 0) - (t.length - q.length) * 0.5;
  }
  let score = 0;
  let ti = 0;
  let prev = -2;
  for (const ch of q) {
    if (ch === ' ') continue;
    const found = t.indexOf(ch, ti);
    if (found < 0) return null;
    const atWordStart = found === 0 || /[\s:/\-_(]/.test(t[found - 1] ?? '');
    score += found === prev + 1 ? 15 : atWordStart ? 10 : 1;
    prev = found;
    ti = found + 1;
  }
  return score - t.length * 0.1;
}
