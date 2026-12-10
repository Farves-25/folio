import { describe, expect, it } from 'vitest';
import { nextPage, prevPage, spreadPages, visiblePages } from './spreads';

describe('spreads', () => {
  it('puts page 1 alone on the right, then pairs even|odd', () => {
    expect(spreadPages(1, 10, true)).toEqual({ left: null, right: 1 });
    expect(spreadPages(2, 10, true)).toEqual({ left: 2, right: 3 });
    expect(spreadPages(3, 10, true)).toEqual({ left: 2, right: 3 });
    expect(spreadPages(10, 10, true)).toEqual({ left: 10, right: null });
  });

  it('walks spreads forwards and backwards', () => {
    expect(nextPage(1, 10, true)).toBe(4 - 2);
    expect(nextPage(3, 10, true)).toBe(4);
    expect(nextPage(9, 9, true)).toBeNull();
    expect(nextPage(10, 10, true)).toBeNull();
    expect(prevPage(4, 10, true)).toBe(2);
    expect(prevPage(2, 10, true)).toBe(1);
    expect(prevPage(1, 10, true)).toBeNull();
  });

  it('walks single pages', () => {
    expect(nextPage(5, 5, false)).toBeNull();
    expect(prevPage(5, 5, false)).toBe(4);
    expect(visiblePages(7, 9, false)).toEqual([7]);
    expect(visiblePages(7, 9, true)).toEqual([6, 7]);
  });

  it('clamps out-of-range pages', () => {
    expect(spreadPages(99, 5, false)).toEqual({ left: null, right: 5 });
    expect(spreadPages(-3, 5, true)).toEqual({ left: null, right: 1 });
  });
});
