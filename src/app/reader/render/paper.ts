import type { PageTheme } from '../../core/models';

/**
 * Paper look shared by the DOM pages and the WebGL curl, so both render the
 * same pixels and the hand-off between them is invisible.
 */

export const GRAIN_SIZE = 256;

let grainCanvas: HTMLCanvasElement | null = null;
let grainUrl: string | null = null;

function hash(x: number, y: number): number {
  let h = (x * 374761393 + y * 668265263) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}

/** Tileable paper grain: fine speckle plus faint long fibres. Values sit just below white. */
export function paperGrain(): HTMLCanvasElement {
  if (grainCanvas) return grainCanvas;
  const size = GRAIN_SIZE;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;
  const img = ctx.createImageData(size, size);
  // Low-frequency cloudiness, tileable by wrapping the lattice.
  const cell = 32;
  const lattice = size / cell;
  const smooth = (t: number): number => t * t * (3 - 2 * t);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const gx = x / cell;
      const gy = y / cell;
      const x0 = Math.floor(gx) % lattice;
      const y0 = Math.floor(gy) % lattice;
      const x1 = (x0 + 1) % lattice;
      const y1 = (y0 + 1) % lattice;
      const fx = smooth(gx - Math.floor(gx));
      const fy = smooth(gy - Math.floor(gy));
      const a = hash(x0, y0) + (hash(x1, y0) - hash(x0, y0)) * fx;
      const b = hash(x0, y1) + (hash(x1, y1) - hash(x0, y1)) * fx;
      const cloud = a + (b - a) * fy;
      const speckle = hash(x + 7919, y + 104729);
      const v = 1 - 0.018 * cloud - 0.03 * speckle * speckle;
      const i = (y * size + x) * 4;
      const c = Math.round(v * 255);
      img.data[i] = img.data[i + 1] = img.data[i + 2] = c;
      img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  // Fibres: short faint strokes, wrapped at the edges so the tile stays seamless.
  ctx.globalAlpha = 0.035;
  ctx.strokeStyle = '#000';
  ctx.lineWidth = 0.6;
  for (let i = 0; i < 70; i++) {
    const x = hash(i, 1) * size;
    const y = hash(i, 2) * size;
    const angle = hash(i, 3) * Math.PI;
    const len = 6 + hash(i, 4) * 22;
    for (const [ox, oy] of [
      [0, 0],
      [-size, 0],
      [0, -size],
      [-size, -size],
    ] as const) {
      ctx.beginPath();
      ctx.moveTo(x + ox, y + oy);
      ctx.quadraticCurveTo(
        x + ox + Math.cos(angle) * len * 0.5 + 2,
        y + oy + Math.sin(angle) * len * 0.5 - 2,
        x + ox + Math.cos(angle) * len,
        y + oy + Math.sin(angle) * len,
      );
      ctx.stroke();
    }
  }
  grainCanvas = canvas;
  return canvas;
}

export function paperGrainUrl(): string {
  grainUrl ??= paperGrain().toDataURL('image/png');
  return grainUrl;
}

/** Per-channel affine colour transform: out = in * scale + offset (sRGB, 0–1). */
export interface ColorTransform {
  readonly scale: readonly [number, number, number];
  readonly offset: readonly [number, number, number];
}

/** Paper tone for the sepia theme and the ink it maps black to. */
const SEPIA_PAPER: readonly [number, number, number] = [0.957, 0.925, 0.847];
const SEPIA_INK: readonly [number, number, number] = [0.2, 0.15, 0.1];

/** Background of pages rendered with the dark (smart-invert) theme. */
export const DARK_PAPER = '#24221f';
/** Brightest ink on dark pages, softer than pure white. */
export const DARK_INK = '#e8e1d4';

export function pageColorTransform(theme: PageTheme, brightness: number, warmth: number): ColorTransform {
  let scale: [number, number, number] = [1, 1, 1];
  let offset: [number, number, number] = [0, 0, 0];
  if (theme === 'sepia') {
    scale = [0, 1, 2].map((i) => (SEPIA_PAPER[i] ?? 1) - (SEPIA_INK[i] ?? 0)) as [number, number, number];
    offset = [...SEPIA_INK];
  }
  const warm: [number, number, number] = [1, 1 - 0.07 * warmth, 1 - 0.24 * warmth];
  scale = scale.map((s, i) => s * (warm[i] ?? 1) * brightness) as [number, number, number];
  offset = offset.map((o, i) => o * (warm[i] ?? 1) * brightness) as [number, number, number];
  return { scale, offset };
}

export function isIdentity(t: ColorTransform): boolean {
  return t.scale.every((s) => Math.abs(s - 1) < 1e-4) && t.offset.every((o) => Math.abs(o) < 1e-4);
}

/** `values` for an SVG feColorMatrix implementing the transform. */
export function colorMatrixValues(t: ColorTransform): string {
  const [sr, sg, sb] = t.scale;
  const [or, og, ob] = t.offset;
  return `${sr} 0 0 0 ${or}  0 ${sg} 0 0 ${og}  0 0 ${sb} 0 ${ob}  0 0 0 1 0`;
}

export function hexToRgb(hex: string): [number, number, number] {
  const h = hex.replace('#', '');
  const n = parseInt(h.length === 3 ? h.replace(/(.)/g, '$1$1') : h, 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}
