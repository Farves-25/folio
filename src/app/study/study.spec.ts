import { describe, expect, it } from 'vitest';
import type { PomodoroState, ReadingSession } from '../core/models';
import { nextPhase, settle } from './pomodoro.service';
import { bestStreak, formatMinutes, lastDays, minutesByDay, perBook, streak } from './stats';

const S = { focusMinutes: 25, shortBreakMinutes: 5, longBreakMinutes: 15, longBreakEvery: 4, autoStartNext: false };
const base: PomodoroState = { phase: 'focus', status: 'running', endsAt: 1_000, remainingMs: 0, completedFocus: 0, bookId: null };

describe('pomodoro', () => {
  it('alternates focus and breaks, with a long break every 4th', () => {
    expect(nextPhase(base, S)).toEqual({ phase: 'short-break', completedFocus: 1 });
    expect(nextPhase({ ...base, completedFocus: 3 }, S)).toEqual({ phase: 'long-break', completedFocus: 4 });
    expect(nextPhase({ ...base, phase: 'long-break', completedFocus: 4 }, S)).toEqual({ phase: 'focus', completedFocus: 0 });
  });

  it('resumes from timestamps: still running before endsAt', () => {
    expect(settle(base, S, 999).finished).toBeNull();
  });

  it('finishes a phase that ended while closed, once', () => {
    const { state, finished } = settle(base, S, 10 * 60 * 60_000);
    expect(finished).toBe('focus');
    expect(state).toMatchObject({ phase: 'short-break', status: 'idle', endsAt: null, remainingMs: 5 * 60_000 });
  });

  it('auto-starts the next phase only if the app saw the end promptly', () => {
    const auto = { ...S, autoStartNext: true };
    expect(settle(base, auto, 1_500).state.status).toBe('running');
    expect(settle(base, auto, 1_000 + 5 * 60_000).state.status).toBe('idle');
  });
});

const at = (day: string, h = 10): number => Date.parse(`${day}T${String(h).padStart(2, '0')}:00:00`);
const sess = (bookId: string, day: string, minutes: number, pages = 3): ReadingSession => ({
  id: bookId + day + minutes,
  bookId,
  start: at(day),
  end: at(day) + minutes * 60_000,
  day,
  pagesRead: pages,
});

describe('reading stats', () => {
  const sessions = [sess('a', '2026-12-07', 40), sess('a', '2026-12-08', 10), sess('b', '2026-12-08', 25), sess('a', '2026-12-09', 31), sess('b', '2026-12-10', 12)];
  const byDay = minutesByDay(sessions);

  it('totals by day and zero-fills recent days', () => {
    expect(byDay.get('2026-12-08')).toBe(35);
    expect(lastDays(byDay, 5, at('2026-12-10', 20)).map((d) => d.minutes)).toEqual([0, 40, 35, 31, 12]);
  });

  it('counts the goal streak, not breaking it for an unfinished today', () => {
    expect(streak(byDay, 30, at('2026-12-10', 20))).toBe(3);
    expect(streak(byDay, 30, at('2026-12-11', 9))).toBe(0);
    expect(bestStreak(byDay, 30)).toBe(3);
  });

  it('ranks books by time', () => {
    expect(perBook(sessions).map((b) => [b.bookId, b.minutes])).toEqual([
      ['a', 81],
      ['b', 37],
    ]);
  });

  it('formats durations', () => {
    expect(formatMinutes(0.4)).toBe('under 1 min');
    expect(formatMinutes(85)).toBe('1 h 25 min');
    expect(formatMinutes(120)).toBe('2 h');
  });
});

import { normalizeWord, parseApi } from './dictionary.service';

describe('dictionary', () => {
  it('normalizes selected words', () => {
    expect(normalizeWord(' Attention, ')).toBe('attention');
    expect(normalizeWord('“Don’t”')).toBe("don't");
    expect(normalizeWord('a whole long sentence here')).toBe('');
    expect(normalizeWord('1984')).toBe('');
  });

  it('keeps up to three definitions per part of speech', () => {
    const api = [
      { phonetic: '/əˈtɛnʃən/', meanings: [{ partOfSpeech: 'noun', definitions: [{ definition: 'a' }, { definition: 'b' }, { definition: 'c' }, { definition: 'd' }] }] },
      { meanings: [{ partOfSpeech: 'noun', definitions: [{ definition: 'e' }] }, { partOfSpeech: 'verb', definitions: [{ definition: 'f' }] }] },
    ];
    const e = parseApi('attention', api, 1);
    expect(e.found).toBe(true);
    expect(e.phonetic).toBe('/əˈtɛnʃən/');
    expect(e.meanings).toEqual([
      { partOfSpeech: 'noun', definitions: ['a', 'b', 'c'] },
      { partOfSpeech: 'verb', definitions: ['f'] },
    ]);
    expect(parseApi('zzz', { title: 'No Definitions Found' }, 1).found).toBe(false);
  });
});
