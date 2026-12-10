import { describe, expect, it } from 'vitest';
import { computeFold, constrainTarget, deformPoint, spineShade, turnProgress } from './curl-geometry';

const W = 400;
const H = 560;

describe('curl geometry', () => {
  it('lies flat when the corner has not moved', () => {
    const fold = computeFold({ x: W, y: H }, { x: W, y: H }, W, 50);
    expect(fold.flat).toBe(true);
    expect(deformPoint(fold, 120, 80)).toEqual({ x: 120, y: 80, z: 0, theta: 0 });
  });

  it('carries the grabbed corner exactly onto the pointer', () => {
    const grab = { x: W, y: H };
    for (const target of [
      { x: 300, y: 500 },
      { x: 120, y: 420 },
      { x: -150, y: 380 },
      { x: -W + 5, y: H - 3 },
    ]) {
      const fold = computeFold(grab, target, W, 60);
      const p = deformPoint(fold, grab.x, grab.y);
      expect(p.x).toBeCloseTo(target.x, 6);
      expect(p.y).toBeCloseTo(target.y, 6);
    }
  });

  it('keeps paper on the spine side of the fold flat', () => {
    const fold = computeFold({ x: W, y: H }, { x: 200, y: 450 }, W, 60);
    const spinePoint = deformPoint(fold, 0, 10);
    expect(spinePoint.z).toBe(0);
    expect(spinePoint.x).toBe(0);
  });

  it('turns the sheet over completely at the end of a turn', () => {
    const fold = computeFold({ x: W, y: 300 }, { x: -W, y: 300 }, W, 60);
    expect(fold.radius).toBeCloseTo(0, 6);
    const p = deformPoint(fold, 100, 200);
    expect(p.x).toBeCloseTo(-100, 3);
    expect(p.y).toBeCloseTo(200, 3);
    expect(turnProgress({ x: W, y: 300 }, { x: -W, y: 300 }, W)).toBe(1);
  });

  it('never stretches the paper away from the spine', () => {
    const grab = { x: W, y: H };
    const m = constrainTarget(grab, { x: 900, y: -700 }, H);
    expect(Math.hypot(m.x, m.y)).toBeLessThanOrEqual(Math.hypot(grab.x, grab.y) + 1e-6);
    expect(Math.hypot(m.x, m.y - H)).toBeLessThanOrEqual(W + 1e-6);
  });

  it('shades the gutter and fades towards the page', () => {
    expect(spineShade(0, W)).toBeLessThan(0.8);
    expect(spineShade(W * 0.5, W)).toBeGreaterThan(0.98);
  });
});
