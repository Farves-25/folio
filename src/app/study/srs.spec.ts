import { describe, expect, it } from 'vitest';
import { DAY_MS, MIN_EASE, RELEARN_MS, formatInterval, newSrs, review } from './srs';

const NOW = Date.UTC(2026, 11, 10, 12);

describe('SM-2', () => {
  it('grows intervals 1 → 6 → interval × ease', () => {
    let s = review(newSrs(NOW), 4, NOW);
    expect(s.interval).toBe(1);
    s = review(s, 4, NOW);
    expect(s.interval).toBe(6);
    s = review(s, 4, NOW);
    expect(s.interval).toBe(15); // 6 × 2.5
    expect(s.repetitions).toBe(3);
    expect(s.due).toBe(NOW + 15 * DAY_MS);
  });

  it('adjusts ease by grade', () => {
    expect(review(newSrs(NOW), 5, NOW).ease).toBeCloseTo(2.6);
    expect(review(newSrs(NOW), 4, NOW).ease).toBeCloseTo(2.5);
    expect(review(newSrs(NOW), 3, NOW).ease).toBeCloseTo(2.36);
  });

  it('lapses restart the card and show it again soon', () => {
    let s = review(review(newSrs(NOW), 4, NOW), 4, NOW);
    s = review(s, 1, NOW);
    expect(s.repetitions).toBe(0);
    expect(s.interval).toBe(0);
    expect(s.lapses).toBe(1);
    expect(s.due).toBe(NOW + RELEARN_MS);
  });

  it('never lets ease fall below 1.3', () => {
    let s = newSrs(NOW);
    for (let i = 0; i < 20; i++) s = review(s, 0, NOW);
    expect(s.ease).toBe(MIN_EASE);
  });

  it('formats intervals for the buttons', () => {
    expect(formatInterval(review(newSrs(NOW), 1, NOW), NOW)).toBe('10 min');
    expect(formatInterval(review(newSrs(NOW), 4, NOW), NOW)).toBe('1 day');
    expect(formatInterval({ ...newSrs(NOW), due: NOW + 90 * DAY_MS }, NOW)).toBe('3 mo');
  });
});
