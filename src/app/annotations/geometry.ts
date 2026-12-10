import type {
  Annotation,
  InkPoint,
  InkStroke,
  PdfPoint,
  PdfRect,
  ShapeAnnotation,
  StampKind,
  TextMarkupAnnotation,
} from '../core/models';
import { inkHex, markerHex } from './annotation-colors';

/**
 * Geometry shared by every annotation renderer (SVG overlay, curl textures,
 * print) and by hit-testing. Annotations live in PDF user space; "view" space
 * is the page at 100% (CSS px, y down), reached with the page's viewport transform.
 */

export type Xform = readonly number[];
export type Vec = readonly [number, number];

export interface ViewRect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

export function apply(t: Xform, x: number, y: number): [number, number] {
  const [a = 1, b = 0, c = 0, d = 1, e = 0, f = 0] = t;
  return [a * x + c * y + e, b * x + d * y + f];
}

export function invert(t: Xform): Xform {
  const [a = 1, b = 0, c = 0, d = 1, e = 0, f = 0] = t;
  const det = a * d - b * c || 1;
  return [d / det, -b / det, -c / det, a / det, (c * f - d * e) / det, (b * e - a * f) / det];
}

/** Length scale of a transform (1 at 100% zoom). */
export function scaleOf(t: Xform): number {
  const [a = 1, b = 0] = t;
  return Math.hypot(a, b) || 1;
}

export function normRect(r: PdfRect): PdfRect {
  const [x1, y1, x2, y2] = r;
  return [Math.min(x1, x2), Math.min(y1, y2), Math.max(x1, x2), Math.max(y1, y2)];
}

export function rectToView(t: Xform, r: PdfRect): ViewRect {
  const [x1, y1, x2, y2] = r;
  const p = apply(t, x1, y1);
  const q = apply(t, x2, y2);
  return { x: Math.min(p[0], q[0]), y: Math.min(p[1], q[1]), w: Math.abs(q[0] - p[0]), h: Math.abs(q[1] - p[1]) };
}

export function viewToPdfRect(inv: Xform, r: ViewRect): PdfRect {
  const p = apply(inv, r.x, r.y);
  const q = apply(inv, r.x + r.w, r.y + r.h);
  return normRect([p[0], p[1], q[0], q[1]]);
}

export function unionRects(rects: readonly PdfRect[]): PdfRect {
  let x1 = Infinity;
  let y1 = Infinity;
  let x2 = -Infinity;
  let y2 = -Infinity;
  for (const r of rects) {
    const [a, b, c, d] = normRect(r);
    x1 = Math.min(x1, a);
    y1 = Math.min(y1, b);
    x2 = Math.max(x2, c);
    y2 = Math.max(y2, d);
  }
  return Number.isFinite(x1) ? [x1, y1, x2, y2] : [0, 0, 0, 0];
}

export function inkBounds(strokes: readonly InkStroke[], width: number): PdfRect {
  let x1 = Infinity;
  let y1 = Infinity;
  let x2 = -Infinity;
  let y2 = -Infinity;
  for (const s of strokes) {
    for (const [x, y] of s.points) {
      x1 = Math.min(x1, x);
      y1 = Math.min(y1, y);
      x2 = Math.max(x2, x);
      y2 = Math.max(y2, y);
    }
  }
  const pad = width;
  return Number.isFinite(x1) ? [x1 - pad, y1 - pad, x2 + pad, y2 + pad] : [0, 0, 0, 0];
}

export const STICKY_SIZE = 20;

/** Bounding box of an annotation in PDF user space. */
export function annotationBounds(a: Annotation): PdfRect {
  switch (a.type) {
    case 'highlight':
    case 'underline':
    case 'strikeout':
    case 'squiggly':
      return unionRects(a.rects);
    case 'ink':
      return a.bounds;
    case 'shape': {
      const pad = a.strokeWidth / 2 + (a.shape === 'arrow' ? a.strokeWidth * 3 : 0);
      const [x1, y1, x2, y2] = normRect(a.geometry);
      return [x1 - pad, y1 - pad, x2 + pad, y2 + pad];
    }
    case 'sticky': {
      const [x, y] = a.point;
      return [x, y - STICKY_SIZE, x + STICKY_SIZE, y];
    }
    case 'textbox':
    case 'stamp':
    case 'area':
      return normRect(a.rect);
  }
}

/** Move an annotation by (dx, dy) in PDF user space. */
export function translate<A extends Annotation>(a: A, dx: number, dy: number): A {
  const mv = (r: PdfRect): PdfRect => [r[0] + dx, r[1] + dy, r[2] + dx, r[3] + dy];
  switch (a.type) {
    case 'highlight':
    case 'underline':
    case 'strikeout':
    case 'squiggly':
      return { ...a, rects: a.rects.map(mv) };
    case 'ink':
      return {
        ...a,
        strokes: a.strokes.map((s) => ({ points: s.points.map(([x, y, p]): InkPoint => [x + dx, y + dy, p]) })),
        bounds: mv(a.bounds),
      };
    case 'shape':
      return { ...a, geometry: mv(a.geometry) };
    case 'sticky':
      return { ...a, point: [a.point[0] + dx, a.point[1] + dy] as PdfPoint };
    case 'textbox':
    case 'stamp':
    case 'area':
      return { ...a, rect: mv(a.rect) };
  }
}

/** Whether an annotation has a resizable box (bottom-right handle). */
export function isResizable(a: Annotation): boolean {
  return a.type === 'textbox' || a.type === 'stamp' || a.type === 'area' || (a.type === 'shape' && (a.shape === 'rect' || a.shape === 'ellipse'));
}

/** Replace the box of a resizable annotation. */
export function withRect<A extends Annotation>(a: A, r: PdfRect): A {
  const n = normRect(r);
  if (a.type === 'shape') return { ...a, geometry: n };
  if (a.type === 'textbox' || a.type === 'stamp' || a.type === 'area') return { ...a, rect: n };
  return a;
}

// ─── hit testing (view space) ────────────────────────────────────────────────

export function distToSegment(p: Vec, a: Vec, b: Vec): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len2 = dx * dx + dy * dy;
  const t = len2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2)) : 0;
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
}

export function pointInPolygon(p: Vec, poly: readonly Vec[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i] ?? [0, 0];
    const [xj, yj] = poly[j] ?? [0, 0];
    if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi || 1e-9) + xi) inside = !inside;
  }
  return inside;
}

function inView(r: ViewRect, p: Vec, pad: number): boolean {
  return p[0] >= r.x - pad && p[0] <= r.x + r.w + pad && p[1] >= r.y - pad && p[1] <= r.y + r.h + pad;
}

/**
 * Does view-space point p touch the annotation? `tol` is in view units.
 * Strokes and outlines are hit near the line; filled things anywhere inside.
 */
export function hitTest(a: Annotation, t: Xform, p: Vec, tol: number): boolean {
  const s = scaleOf(t);
  switch (a.type) {
    case 'highlight':
    case 'underline':
    case 'strikeout':
    case 'squiggly':
      return a.rects.some((r) => inView(rectToView(t, r), p, tol * 0.5));
    case 'ink': {
      if (!inView(rectToView(t, a.bounds), p, tol)) return false;
      const reach = (a.width * s) / 2 + tol;
      for (const stroke of a.strokes) {
        const pts = stroke.points.map(([x, y]) => apply(t, x, y));
        if (pts.length === 1 && pts[0] && Math.hypot(pts[0][0] - p[0], pts[0][1] - p[1]) <= reach) return true;
        for (let i = 1; i < pts.length; i++) {
          const a0 = pts[i - 1];
          const a1 = pts[i];
          if (a0 && a1 && distToSegment(p, a0, a1) <= reach) return true;
        }
      }
      return false;
    }
    case 'shape': {
      const [x1, y1, x2, y2] = a.geometry;
      const A = apply(t, x1, y1);
      const B = apply(t, x2, y2);
      const reach = (a.strokeWidth * s) / 2 + tol;
      if (a.shape === 'line' || a.shape === 'arrow') return distToSegment(p, A, B) <= reach;
      const r = rectToView(t, a.geometry);
      if (a.fill && inView(r, p, 0)) return true;
      if (a.shape === 'rect') {
        if (!inView(r, p, reach)) return false;
        return !inView({ x: r.x + reach, y: r.y + reach, w: r.w - 2 * reach, h: r.h - 2 * reach }, p, 0);
      }
      const rx = r.w / 2;
      const ry = r.h / 2;
      const nx = (p[0] - (r.x + rx)) / Math.max(rx, 1);
      const ny = (p[1] - (r.y + ry)) / Math.max(ry, 1);
      const d = Math.hypot(nx, ny);
      return Math.abs(d - 1) * Math.min(rx, ry) <= reach;
    }
    default:
      return inView(rectToView(t, annotationBounds(a)), p, tol * 0.5);
  }
}

// ─── strokes ─────────────────────────────────────────────────────────────────

const f = (n: number): string => (Math.round(n * 100) / 100).toString();

/**
 * Filled outline of a pressure-sensitive pen stroke. Points are [x, y, pressure]
 * in any y-down space; `size` is the nominal width in the same units.
 */
export function penOutline(points: readonly (readonly [number, number, number])[], size: number): string {
  const n = points.length;
  if (!n) return '';
  const radius = (pr: number): number => (size / 2) * (0.4 + 1.2 * Math.max(0, Math.min(1, pr)));
  const first = points[0] ?? [0, 0, 0.5];
  if (n === 1) {
    const r = radius(first[2]);
    return `M${f(first[0] - r)} ${f(first[1])}a${f(r)} ${f(r)} 0 1 0 ${f(2 * r)} 0a${f(r)} ${f(r)} 0 1 0 ${f(-2 * r)} 0Z`;
  }
  const left: [number, number][] = [];
  const right: [number, number][] = [];
  const radii: number[] = [];
  for (let i = 0; i < n; i++) {
    const p = points[i] ?? first;
    const prev = points[Math.max(0, i - 1)] ?? p;
    const next = points[Math.min(n - 1, i + 1)] ?? p;
    let tx = next[0] - prev[0];
    let ty = next[1] - prev[1];
    const len = Math.hypot(tx, ty) || 1;
    tx /= len;
    ty /= len;
    // Ease in and out over the first and last few points, like a nib touching down.
    const taper = Math.min(1, 0.55 + 0.15 * Math.min(i, n - 1 - i));
    const r = radius(p[2]) * taper;
    radii.push(r);
    left.push([p[0] - ty * r, p[1] + tx * r]);
    right.push([p[0] + ty * r, p[1] - tx * r]);
  }
  const rEnd = radii[n - 1] ?? 1;
  const rStart = radii[0] ?? 1;
  let d = `M${f(left[0]?.[0] ?? 0)} ${f(left[0]?.[1] ?? 0)}`;
  d += smoothThrough(left);
  const endR = right[n - 1] ?? [0, 0];
  d += `A${f(rEnd)} ${f(rEnd)} 0 0 1 ${f(endR[0])} ${f(endR[1])}`;
  d += smoothThrough([...right].reverse());
  const startL = left[0] ?? [0, 0];
  d += `A${f(rStart)} ${f(rStart)} 0 0 1 ${f(startL[0])} ${f(startL[1])}Z`;
  return d;
}

/** Quadratic curves through the midpoints of a polyline (starting at its first point). */
function smoothThrough(pts: readonly (readonly [number, number])[]): string {
  if (pts.length < 3) return pts.slice(1).map(([x, y]) => `L${f(x)} ${f(y)}`).join('');
  let d = '';
  for (let i = 1; i < pts.length - 1; i++) {
    const p = pts[i] ?? [0, 0];
    const q = pts[i + 1] ?? p;
    d += `Q${f(p[0])} ${f(p[1])} ${f((p[0] + q[0]) / 2)} ${f((p[1] + q[1]) / 2)}`;
  }
  const last = pts[pts.length - 1] ?? [0, 0];
  return d + `L${f(last[0])} ${f(last[1])}`;
}

/** Centre line of a stroke, smoothed (highlighter marker, previews). */
export function polylinePath(points: readonly (readonly [number, number] | readonly [number, number, number])[]): string {
  if (!points.length) return '';
  const first = points[0] ?? [0, 0];
  if (points.length === 1) return `M${f(first[0])} ${f(first[1])}l0.01 0`;
  return `M${f(first[0])} ${f(first[1])}` + smoothThrough(points.map((p) => [p[0], p[1]] as const));
}

export function rectPath(r: ViewRect): string {
  return `M${f(r.x)} ${f(r.y)}h${f(r.w)}v${f(r.h)}h${f(-r.w)}Z`;
}

export function roundRectPath(r: ViewRect, radius: number): string {
  const k = Math.min(radius, r.w / 2, r.h / 2);
  return (
    `M${f(r.x + k)} ${f(r.y)}h${f(r.w - 2 * k)}a${f(k)} ${f(k)} 0 0 1 ${f(k)} ${f(k)}v${f(r.h - 2 * k)}` +
    `a${f(k)} ${f(k)} 0 0 1 ${f(-k)} ${f(k)}h${f(-(r.w - 2 * k))}a${f(k)} ${f(k)} 0 0 1 ${f(-k)} ${f(-k)}` +
    `v${f(-(r.h - 2 * k))}a${f(k)} ${f(k)} 0 0 1 ${f(k)} ${f(-k)}Z`
  );
}

export function ellipsePath(r: ViewRect): string {
  const rx = r.w / 2;
  const ry = r.h / 2;
  const cx = r.x + rx;
  const cy = r.y + ry;
  return `M${f(cx - rx)} ${f(cy)}a${f(rx)} ${f(ry)} 0 1 0 ${f(2 * rx)} 0a${f(rx)} ${f(ry)} 0 1 0 ${f(-2 * rx)} 0Z`;
}

export function wavePath(x1: number, x2: number, y: number, amp: number, wavelength: number): string {
  let d = `M${f(x1)} ${f(y)}`;
  let up = true;
  for (let x = x1; x < x2; x += wavelength / 2) {
    const nx = Math.min(x2, x + wavelength / 2);
    d += `Q${f((x + nx) / 2)} ${f(y + (up ? -amp : amp) * 2)} ${f(nx)} ${f(y)}`;
    up = !up;
  }
  return d;
}

export function arrowHeadPath(from: Vec, to: Vec, width: number): string {
  const ang = Math.atan2(to[1] - from[1], to[0] - from[0]);
  const len = Math.max(8, width * 4.2);
  const spread = Math.PI / 7.5;
  const a: Vec = [to[0] - len * Math.cos(ang - spread), to[1] - len * Math.sin(ang - spread)];
  const b: Vec = [to[0] - len * Math.cos(ang + spread), to[1] - len * Math.sin(ang + spread)];
  return `M${f(to[0])} ${f(to[1])}L${f(a[0])} ${f(a[1])}L${f(b[0])} ${f(b[1])}Z`;
}

// ─── marks: what to draw, in view space ──────────────────────────────────────

export type Blend = 'multiply' | 'normal';

export interface PathMark {
  readonly kind: 'path';
  readonly d: string;
  readonly fill: string | null;
  readonly stroke: string | null;
  readonly width: number;
  readonly opacity: number;
  readonly blend: Blend;
  readonly cap?: 'round' | 'butt';
  readonly dash?: readonly number[];
}

export interface TextMark {
  readonly kind: 'text';
  readonly box: ViewRect;
  readonly text: string;
  readonly size: number;
  readonly color: string;
  readonly weight: number;
  readonly align: 'left' | 'center';
  /** Letter spacing in em. */
  readonly tracking: number;
  readonly wrap: boolean;
}

export type Mark = PathMark | TextMark;

export const STAMP_LABELS: Readonly<Record<StampKind, string>> = {
  important: 'IMPORTANT',
  review: 'REVIEW',
  question: 'QUESTION',
  done: 'DONE',
  idea: 'IDEA',
};

/** Default stamp size in PDF points. */
export function stampSize(kind: StampKind): { w: number; h: number } {
  return { w: Math.max(64, STAMP_LABELS[kind].length * 9.6 + 22), h: 30 };
}

export const TEXTBOX_PADDING = 4;

/**
 * Everything needed to draw an annotation, in view space at 100%.
 * `dark` switches marker blending: multiply vanishes on dark paper, so markers
 * become translucent washes there.
 */
export function marksFor(a: Annotation, t: Xform, dark: boolean): Mark[] {
  const s = scaleOf(t);
  const markerOpacity = (base: number): number => (dark ? 0.34 : base) * a.opacity;
  const blend: Blend = dark ? 'normal' : 'multiply';
  const ink = inkHex(a.color);
  const marker = markerHex(a.color);
  switch (a.type) {
    case 'highlight': {
      const d = (a as TextMarkupAnnotation).rects.map((r) => rectPath(rectToView(t, r))).join('');
      return [{ kind: 'path', d, fill: marker, stroke: null, width: 0, opacity: markerOpacity(0.9), blend }];
    }
    case 'underline':
    case 'strikeout': {
      const d = a.rects
        .map((r) => {
          const v = rectToView(t, r);
          const th = Math.max(1, v.h * 0.075);
          const y = a.type === 'underline' ? v.y + v.h - th * 1.2 : v.y + v.h * 0.55 - th / 2;
          return rectPath({ x: v.x, y, w: v.w, h: th });
        })
        .join('');
      return [{ kind: 'path', d, fill: ink, stroke: null, width: 0, opacity: a.opacity, blend: 'normal' }];
    }
    case 'squiggly': {
      const marks: Mark[] = [];
      for (const r of a.rects) {
        const v = rectToView(t, r);
        const amp = Math.max(0.8, v.h * 0.07);
        const d = wavePath(v.x, v.x + v.w, v.y + v.h - amp * 1.6, amp, Math.max(4, v.h * 0.34));
        marks.push({ kind: 'path', d, fill: null, stroke: ink, width: Math.max(0.9, v.h * 0.06), opacity: a.opacity, blend: 'normal', cap: 'round' });
      }
      return marks;
    }
    case 'ink': {
      if (a.tool === 'highlighter') {
        const d = a.strokes.map((st) => polylinePath(st.points.map(([x, y]) => apply(t, x, y)))).join('');
        return [{ kind: 'path', d, fill: null, stroke: marker, width: a.width * s, opacity: markerOpacity(0.75), blend, cap: 'round' }];
      }
      const d = a.strokes.map((st) => penOutline(st.points.map(([x, y, p]) => [...apply(t, x, y), p] as const), a.width * s)).join('');
      return [{ kind: 'path', d, fill: ink, stroke: null, width: 0, opacity: a.opacity, blend: 'normal' }];
    }
    case 'shape':
      return shapeMarks(a, t, s, ink, blend, markerOpacity(0.35));
    case 'area': {
      const v = rectToView(t, a.rect);
      return [
        { kind: 'path', d: rectPath(v), fill: marker, stroke: null, width: 0, opacity: markerOpacity(0.5), blend },
        { kind: 'path', d: rectPath(v), fill: null, stroke: ink, width: 1.2, opacity: 0.85 * a.opacity, blend: 'normal', dash: [5, 3] },
      ];
    }
    case 'textbox': {
      const v = rectToView(t, a.rect);
      return [
        {
          kind: 'text',
          box: { x: v.x + TEXTBOX_PADDING * s, y: v.y + TEXTBOX_PADDING * s, w: v.w - 2 * TEXTBOX_PADDING * s, h: v.h - 2 * TEXTBOX_PADDING * s },
          text: a.text,
          size: a.fontSize * s,
          color: ink,
          weight: 500,
          align: 'left',
          tracking: 0,
          wrap: true,
        },
      ];
    }
    case 'sticky': {
      const [px, py] = apply(t, a.point[0], a.point[1]);
      const k = STICKY_SIZE * s;
      const box: ViewRect = { x: px, y: py, w: k, h: k };
      const fold = k * 0.32;
      const body = `M${f(box.x)} ${f(box.y)}h${f(k)}v${f(k - fold)}l${f(-fold)} ${f(fold)}h${f(-(k - fold))}Z`;
      const corner = `M${f(box.x + k)} ${f(box.y + k - fold)}h${f(-fold)}v${f(fold)}Z`;
      const lines = [0.34, 0.54].map((fy) => `M${f(box.x + k * 0.2)} ${f(box.y + k * fy)}h${f(k * 0.6)}`).join('');
      return [
        { kind: 'path', d: body, fill: marker, stroke: ink, width: 1, opacity: a.opacity, blend: 'normal' },
        { kind: 'path', d: corner, fill: ink, stroke: null, width: 0, opacity: 0.35 * a.opacity, blend: 'normal' },
        { kind: 'path', d: lines, fill: null, stroke: ink, width: 1.1, opacity: 0.8 * a.opacity, blend: 'normal', cap: 'round' },
      ];
    }
    case 'stamp': {
      const v = rectToView(t, a.rect);
      const r = Math.min(v.h * 0.22, 6 * s);
      return [
        { kind: 'path', d: roundRectPath(v, r), fill: marker, stroke: null, width: 0, opacity: (dark ? 0.25 : 0.22) * a.opacity, blend: 'normal' },
        { kind: 'path', d: roundRectPath({ x: v.x + 1, y: v.y + 1, w: v.w - 2, h: v.h - 2 }, r), fill: null, stroke: ink, width: 2 * s, opacity: a.opacity, blend: 'normal' },
        {
          kind: 'text',
          box: v,
          text: STAMP_LABELS[a.stamp],
          size: v.h * 0.42,
          color: ink,
          weight: 800,
          align: 'center',
          tracking: 0.08,
          wrap: false,
        },
      ];
    }
  }
}

function shapeMarks(a: ShapeAnnotation, t: Xform, s: number, ink: string, blend: Blend, fillOpacity: number): Mark[] {
  const [x1, y1, x2, y2] = a.geometry;
  const width = a.strokeWidth * s;
  const stroke = (d: string): PathMark => ({ kind: 'path', d, fill: null, stroke: ink, width, opacity: a.opacity, blend: 'normal', cap: 'round' });
  if (a.shape === 'line' || a.shape === 'arrow') {
    const A = apply(t, x1, y1);
    const B = apply(t, x2, y2);
    const marks: Mark[] = [stroke(`M${f(A[0])} ${f(A[1])}L${f(B[0])} ${f(B[1])}`)];
    if (a.shape === 'arrow') marks.push({ kind: 'path', d: arrowHeadPath(A, B, width), fill: ink, stroke: ink, width: width * 0.6, opacity: a.opacity, blend: 'normal' });
    return marks;
  }
  const v = rectToView(t, a.geometry);
  const d = a.shape === 'rect' ? rectPath(v) : ellipsePath(v);
  const marks: Mark[] = [];
  if (a.fill) marks.push({ kind: 'path', d, fill: markerHex(a.fill), stroke: null, width: 0, opacity: fillOpacity, blend });
  marks.push(stroke(d));
  return marks;
}

/** Wrap text into lines that fit `maxWidth`, given a width measure. Words too long for a line are broken. */
export function wrapLines(text: string, maxWidth: number, measure: (s: string) => number): string[] {
  const out: string[] = [];
  for (const para of text.split('\n')) {
    let line = '';
    for (const token of para.split(/(\s+)/)) {
      if (!token) continue;
      const next = line + token;
      if (measure(next.trimEnd()) <= maxWidth) {
        line = next;
        continue;
      }
      if (line.trim()) out.push(line.trimEnd());
      line = token.trimStart();
      while (line.length > 1 && measure(line) > maxWidth) {
        let cut = line.length - 1;
        while (cut > 1 && measure(line.slice(0, cut)) > maxWidth) cut--;
        out.push(line.slice(0, cut));
        line = line.slice(cut);
      }
    }
    out.push(line.trimEnd());
  }
  return out;
}
