import type { ReviewGrade, SrsState, Timestamp } from '../core/models';

export const DAY_MS = 86_400_000;
/** A failed card comes back in the same session, after this delay. */
export const RELEARN_MS = 10 * 60_000;
export const MIN_EASE = 1.3;

export function newSrs(now: Timestamp): SrsState {
  return { ease: 2.5, interval: 0, repetitions: 0, lapses: 0, due: now, lastReviewedAt: null };
}

/**
 * SM-2 (Wozniak, 1990). Grades 0–2 are lapses: the card restarts and is shown
 * again in this session. Grades 3–5 grow the interval 1 → 6 → interval × ease days.
 * Ease changes by 0.1 − (5 − q)(0.08 + (5 − q)·0.02), never below 1.3.
 */
export function review(s: SrsState, grade: ReviewGrade, now: Timestamp): SrsState {
  const q = grade;
  const ease = Math.max(MIN_EASE, s.ease + (0.1 - (5 - q) * (0.08 + (5 - q) * 0.02)));
  if (q < 3) {
    return { ease, interval: 0, repetitions: 0, lapses: s.lapses + 1, due: now + RELEARN_MS, lastReviewedAt: now };
  }
  const interval = s.repetitions === 0 ? 1 : s.repetitions === 1 ? 6 : Math.max(1, Math.round(s.interval * s.ease));
  return { ease, interval, repetitions: s.repetitions + 1, lapses: s.lapses, due: now + interval * DAY_MS, lastReviewedAt: now };
}

/** The four buttons shown while reviewing, mapped to SM-2 grades. */
export const GRADE_BUTTONS: readonly { readonly grade: ReviewGrade; readonly label: string; readonly key: string }[] = [
  { grade: 1, label: 'Again', key: '1' },
  { grade: 3, label: 'Hard', key: '2' },
  { grade: 4, label: 'Good', key: '3' },
  { grade: 5, label: 'Easy', key: '4' },
];

/** "10 min", "1 day", "6 days", "3 mo" — for the grade buttons. */
export function formatInterval(next: SrsState, now: Timestamp): string {
  const ms = next.due - now;
  if (ms < DAY_MS) return `${Math.max(1, Math.round(ms / 60_000))} min`;
  const days = Math.round(ms / DAY_MS);
  if (days < 31) return days === 1 ? '1 day' : `${days} days`;
  if (days < 365) return `${Math.round(days / 30)} mo`;
  return `${(days / 365).toFixed(1).replace(/\.0$/, '')} yr`;
}

/** End of the local day containing `now`: cards due before it count as due today. */
export function endOfDay(now: Timestamp): Timestamp {
  const d = new Date(now);
  d.setHours(23, 59, 59, 999);
  return d.getTime();
}
