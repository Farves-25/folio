/**
 * Page ↔ spread arithmetic. Spreads follow printed books: page 1 (the recto
 * of the first leaf) sits alone on the right, then 2|3, 4|5, …
 */

export interface SpreadPages {
  readonly left: number | null;
  readonly right: number | null;
}

export function spreadPages(page: number, numPages: number, spread: boolean): SpreadPages {
  const p = clampPage(page, numPages);
  if (!spread) return { left: null, right: p };
  if (p === 1) return { left: null, right: 1 };
  const left = p % 2 === 0 ? p : p - 1;
  return { left, right: left + 1 <= numPages ? left + 1 : null };
}

/** Pages currently on screen, in reading order. */
export function visiblePages(page: number, numPages: number, spread: boolean): number[] {
  const s = spreadPages(page, numPages, spread);
  return [s.left, s.right].filter((p): p is number => p !== null);
}

export function nextPage(page: number, numPages: number, spread: boolean): number | null {
  const p = clampPage(page, numPages);
  if (!spread) return p < numPages ? p + 1 : null;
  const s = spreadPages(p, numPages, true);
  const last = s.right ?? s.left ?? p;
  return last < numPages ? last + 1 : null;
}

export function prevPage(page: number, numPages: number, spread: boolean): number | null {
  const p = clampPage(page, numPages);
  if (!spread) return p > 1 ? p - 1 : null;
  const s = spreadPages(p, numPages, true);
  const first = s.left ?? s.right ?? p;
  if (first <= 1) return null;
  return spreadPages(first - 1, numPages, true).left ?? 1;
}

export function clampPage(page: number, numPages: number): number {
  if (!Number.isFinite(page)) return 1;
  return Math.min(Math.max(1, Math.round(page)), Math.max(1, numPages));
}
