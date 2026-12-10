import type { AnnotationColor, PaletteColor } from '../core/models';
import { PALETTE_COLORS } from '../core/models';

/** Translucent marker tones, used with multiply: highlights, highlighter strokes, area fills. */
export const MARKER_HEX: Readonly<Record<PaletteColor, string>> = {
  yellow: '#ffd84d',
  green: '#8fdc7a',
  blue: '#7cc4ff',
  pink: '#ff9cc9',
  purple: '#c3a2ff',
  orange: '#ffb067',
  red: '#ff7d72',
  teal: '#5fdbc9',
};

/** Deeper ink tones of the same hues: pen, shapes, lines, text and stamps. */
export const INK_HEX: Readonly<Record<PaletteColor, string>> = {
  yellow: '#c98a00',
  green: '#2f9e44',
  blue: '#1c7ed6',
  pink: '#d6336c',
  purple: '#7048e8',
  orange: '#e8590c',
  red: '#e03131',
  teal: '#0c8599',
};

export const COLOR_LABELS: Readonly<Record<PaletteColor, string>> = {
  yellow: 'Yellow',
  green: 'Green',
  blue: 'Blue',
  pink: 'Pink',
  purple: 'Purple',
  orange: 'Orange',
  red: 'Red',
  teal: 'Teal',
};

export { PALETTE_COLORS };

export function isPaletteColor(color: AnnotationColor): color is PaletteColor {
  return !color.startsWith('#');
}

export function markerHex(color: AnnotationColor): string {
  return isPaletteColor(color) ? MARKER_HEX[color] : color;
}

export function inkHex(color: AnnotationColor): string {
  return isPaletteColor(color) ? INK_HEX[color] : color;
}

export function colorLabel(color: AnnotationColor): string {
  return isPaletteColor(color) ? COLOR_LABELS[color] : color.toUpperCase();
}

/** sRGB 0–1 triple, for PDF export. */
export function hexToUnitRgb(hex: string): [number, number, number] {
  const h = hex.replace('#', '');
  const full = h.length === 3 ? h.replace(/(.)/g, '$1$1') : h.slice(0, 6);
  const n = parseInt(full, 16);
  if (!Number.isFinite(n)) return [0, 0, 0];
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}
