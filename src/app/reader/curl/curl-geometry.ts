/**
 * Pure geometry for the page curl. Everything here is in *local sheet space*:
 * the spine (hinge) is the line x = 0, the free edge of the sheet is x = W,
 * y grows downwards from the top of the page. The renderer mirrors this space
 * for sheets that turn the other way, so the maths only exists once.
 *
 * Model: the sheet is wrapped around a cylinder of radius R whose axis lies on
 * the "fold line". Paper behind the fold stays flat, paper within πR of it
 * wraps around the cylinder, and paper beyond lies flat again, upside down,
 * at height 2R. The shader runs the same maths per vertex (see curl-shaders.ts).
 */

export interface Vec2 {
  readonly x: number;
  readonly y: number;
}

export interface Fold {
  /** A point on the fold line. */
  readonly px: number;
  readonly py: number;
  /** Unit normal of the fold line, pointing towards the lifted part of the sheet. */
  readonly dx: number;
  readonly dy: number;
  /** Cylinder radius in px. */
  readonly radius: number;
  /** True when the sheet lies completely flat (no fold at all). */
  readonly flat: boolean;
}

export const FLAT_FOLD: Fold = { px: 1e6, py: 0, dx: 1, dy: 0, radius: 0, flat: true };

const EPSILON = 1e-3;

function length(x: number, y: number): number {
  return Math.hypot(x, y);
}

/**
 * Keep the dragged corner where paper can physically reach: a point of the
 * sheet can never get further from the two ends of the spine than it is when
 * the sheet lies flat. Alternating projection onto the two discs converges on
 * their intersection (which always contains the grab point itself).
 */
export function constrainTarget(grab: Vec2, target: Vec2, h: number): Vec2 {
  const r0 = length(grab.x, grab.y); // distance to the top of the spine (0, 0)
  const r1 = length(grab.x, grab.y - h); // distance to the bottom of the spine (0, h)
  let x = target.x;
  let y = target.y;
  for (let i = 0; i < 4; i++) {
    const d0 = length(x, y);
    if (d0 > r0) {
      x = (x / d0) * r0;
      y = (y / d0) * r0;
    }
    const d1 = length(x, y - h);
    if (d1 > r1) {
      x = (x / d1) * r1;
      y = h + ((y - h) / d1) * r1;
    }
  }
  return { x, y };
}

/** 0 when the sheet lies flat where it started, 1 when it has fully turned over. */
export function turnProgress(grab: Vec2, target: Vec2, w: number): number {
  return Math.min(1, Math.max(0, length(grab.x - target.x, grab.y - target.y) / (2 * w)));
}

/**
 * Cylinder radius for a given drag distance: tight when the corner has just
 * lifted, roundest mid-turn, flat again as the sheet lands on the other side.
 * It never exceeds what lets the dragged corner reach the pointer.
 */
export function curlRadius(distance: number, w: number, maxRadius: number): number {
  const t = Math.min(1, Math.max(0, distance / (2 * w)));
  const shaped = maxRadius * Math.pow(Math.sin(Math.PI * t), 0.75);
  return Math.max(0, Math.min(shaped, distance / (Math.PI * 1.12)));
}

/**
 * The fold that carries paper point `grab` exactly onto `target` (both in local
 * space). Derivation: with fold normal D = (grab − target)/|grab − target| and
 * the fold line through target + D·t, a point at distance d > πR past the fold
 * lands at −(d − πR). Requiring grab → target gives t = (|grab − target| − πR) / 2.
 */
export function computeFold(grab: Vec2, target: Vec2, w: number, maxRadius: number): Fold {
  const vx = grab.x - target.x;
  const vy = grab.y - target.y;
  const dist = length(vx, vy);
  if (dist < EPSILON) return FLAT_FOLD;
  const dx = vx / dist;
  const dy = vy / dist;
  const radius = curlRadius(dist, w, maxRadius);
  const t = (dist - Math.PI * radius) / 2;
  return { px: target.x + dx * t, py: target.y + dy * t, dx, dy, radius, flat: false };
}

export interface DeformedPoint {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  /** Curl angle: 0 flat, (0, π) on the cylinder, π turned over. */
  readonly theta: number;
}

/** CPU twin of the vertex shader, used by tests and hit-testing. */
export function deformPoint(fold: Fold, x: number, y: number): DeformedPoint {
  if (fold.flat) return { x, y, z: 0, theta: 0 };
  const r = Math.max(fold.radius, 1e-4);
  const d = (x - fold.px) * fold.dx + (y - fold.py) * fold.dy;
  if (d <= 0) return { x, y, z: 0, theta: 0 };
  if (d < Math.PI * r) {
    const theta = d / r;
    const bx = x - fold.dx * d;
    const by = y - fold.dy * d;
    const s = r * Math.sin(theta);
    return { x: bx + fold.dx * s, y: by + fold.dy * s, z: r * (1 - Math.cos(theta)), theta };
  }
  const k = 2 * d - Math.PI * r;
  return { x: x - fold.dx * k, y: y - fold.dy * k, z: 2 * r, theta: Math.PI };
}

/** Smooth ease used for automatic turns. */
export function easeInOut(t: number): number {
  const c = Math.min(1, Math.max(0, t));
  return c < 0.5 ? 4 * c * c * c : 1 - Math.pow(-2 * c + 2, 3) / 2;
}

/** Ease-out for the last part of a released drag. */
export function easeOut(t: number): number {
  const c = Math.min(1, Math.max(0, t));
  return 1 - Math.pow(1 - c, 3);
}

/**
 * Shading near the spine, shared by the WebGL shader and the CSS gradient on
 * static pages so the hand-off between them is invisible.
 * Returns a multiplier (1 = unshaded) for a point `dist` px from the spine.
 */
export function spineShade(dist: number, pageWidth: number, strength = 1): number {
  const a = 0.2 * Math.exp(-dist / (0.035 * pageWidth));
  const b = 0.07 * Math.exp(-dist / (0.2 * pageWidth));
  return 1 - strength * (a + b);
}

/** CSS gradient reproducing `spineShade`, running away from the spine. */
export function spineGradientCss(pageWidth: number, towards: 'left' | 'right', strength = 1): string {
  const stops: string[] = [];
  const reach = 0.5; // fraction of the page covered by the gradient
  const steps = 14;
  for (let i = 0; i <= steps; i++) {
    const f = (i / steps) * reach;
    const alpha = 1 - spineShade(f * pageWidth, pageWidth, strength);
    stops.push(`rgb(0 0 0 / ${alpha.toFixed(4)}) ${(f * 100).toFixed(2)}%`);
  }
  return `linear-gradient(to ${towards}, ${stops.join(', ')})`;
}
