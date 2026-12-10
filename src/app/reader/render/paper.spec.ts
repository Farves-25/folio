import { describe, expect, it } from 'vitest';
import { colorMatrixValues, hexToRgb, isIdentity, pageColorTransform } from './paper';

const apply = (t: ReturnType<typeof pageColorTransform>, rgb: readonly number[]): number[] =>
  rgb.map((c, i) => c * (t.scale[i] ?? 1) + (t.offset[i] ?? 0));

describe('pageColorTransform', () => {
  it('is the identity for plain paper at full brightness and no warmth', () => {
    expect(isIdentity(pageColorTransform('normal', 1, 0))).toBe(true);
    expect(isIdentity(pageColorTransform('dark', 1, 0))).toBe(true);
  });

  it('maps white paper to sepia paper and black ink to brown ink', () => {
    const t = pageColorTransform('sepia', 1, 0);
    const paper = apply(t, [1, 1, 1]);
    const ink = apply(t, [0, 0, 0]);
    expect(paper[0]).toBeCloseTo(0.957, 3);
    expect(paper[2]).toBeCloseTo(0.847, 3);
    expect(ink[0]).toBeCloseTo(0.2, 3);
    expect(ink[0]).toBeGreaterThan(ink[2] ?? 1);
  });

  it('warmth cuts blue more than green and leaves red alone', () => {
    const [r = 0, g = 0, b = 0] = apply(pageColorTransform('normal', 1, 1), [1, 1, 1]);
    expect(r).toBe(1);
    expect(g).toBeLessThan(1);
    expect(b).toBeLessThan(g);
  });

  it('brightness scales the result', () => {
    expect(apply(pageColorTransform('normal', 0.8, 0), [1, 1, 1])).toEqual([0.8, 0.8, 0.8]);
  });
});

describe('colour helpers', () => {
  it('formats an feColorMatrix', () => {
    expect(colorMatrixValues(pageColorTransform('normal', 1, 0))).toBe('1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 1 0');
  });

  it('parses short and long hex', () => {
    expect(hexToRgb('#fff')).toEqual([1, 1, 1]);
    expect(hexToRgb('#000000')).toEqual([0, 0, 0]);
  });
});
