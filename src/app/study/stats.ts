import type { Id, ReadingSession, Timestamp } from '../core/models';
import { localDay } from '../core/util/format';

export interface DayTotal {
  /** YYYY-MM-DD, local. */
  readonly day: string;
  readonly minutes: number;
}

export interface BookTotal {
  readonly bookId: Id;
  readonly minutes: number;
  readonly pages: number;
}

export function sessionMinutes(s: ReadingSession): number {
  return Math.max(0, s.end - s.start) / 60_000;
}

/** Minutes read on each day. */
export function minutesByDay(sessions: readonly ReadingSession[]): Map<string, number> {
  const map = new Map<string, number>();
  for (const s of sessions) map.set(s.day, (map.get(s.day) ?? 0) + sessionMinutes(s));
  return map;
}

/** The last `n` days ending today (oldest first), with zero-filled totals. */
export function lastDays(byDay: ReadonlyMap<string, number>, n: number, now: Timestamp): DayTotal[] {
  const out: DayTotal[] = [];
  const d = new Date(now);
  d.setHours(12, 0, 0, 0);
  for (let i = n - 1; i >= 0; i--) {
    const day = new Date(d);
    day.setDate(d.getDate() - i);
    const key = localDay(day.getTime());
    out.push({ day: key, minutes: byDay.get(key) ?? 0 });
  }
  return out;
}

/**
 * Days in a row meeting the goal, ending today, or yesterday when today's
 * goal is not met yet (an unfinished today doesn't break the streak).
 */
export function streak(byDay: ReadonlyMap<string, number>, goalMinutes: number, now: Timestamp): number {
  const goal = Math.max(1, goalMinutes);
  const d = new Date(now);
  d.setHours(12, 0, 0, 0);
  let n = 0;
  if ((byDay.get(localDay(d.getTime())) ?? 0) >= goal) n++;
  for (;;) {
    d.setDate(d.getDate() - 1);
    if ((byDay.get(localDay(d.getTime())) ?? 0) >= goal) n++;
    else break;
  }
  return n;
}

/** Longest run of goal days ever. */
export function bestStreak(byDay: ReadonlyMap<string, number>, goalMinutes: number): number {
  const goal = Math.max(1, goalMinutes);
  const days = [...byDay.entries()].filter(([, m]) => m >= goal).map(([d]) => d).sort();
  let best = 0;
  let run = 0;
  let prev: number | null = null;
  for (const day of days) {
    const t = Date.parse(day + 'T12:00:00');
    run = prev !== null && Math.round((t - prev) / 86_400_000) === 1 ? run + 1 : 1;
    best = Math.max(best, run);
    prev = t;
  }
  return best;
}

/** Time and pages per book since `since` (inclusive), most read first. */
export function perBook(sessions: readonly ReadingSession[], since: Timestamp = 0): BookTotal[] {
  const map = new Map<Id, { minutes: number; pages: number }>();
  for (const s of sessions) {
    if (s.end < since) continue;
    const t = map.get(s.bookId) ?? { minutes: 0, pages: 0 };
    t.minutes += sessionMinutes(s);
    t.pages += s.pagesRead;
    map.set(s.bookId, t);
  }
  return [...map.entries()].map(([bookId, t]) => ({ bookId, ...t })).sort((a, b) => b.minutes - a.minutes);
}

/** "1 h 25 min", "45 min", "under 1 min". */
export function formatMinutes(min: number): string {
  const m = Math.round(min);
  if (m < 1) return min > 0 ? 'under 1 min' : '0 min';
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  const r = m % 60;
  return r ? `${h} h ${r} min` : `${h} h`;
}
