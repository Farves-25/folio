import type { Annotation } from '../core/models';
import { type Mark, type TextMark, type Xform, marksFor, wrapLines } from './geometry';

export const ANNOTATION_FONT = `"Inter Variable", "Inter", system-ui, -apple-system, "Segoe UI", sans-serif`;

/** Paints annotations on a canvas, for drawing onto a page image (curl textures, print). */
export type AnnotationPainter = (ctx: CanvasRenderingContext2D, width: number, height: number) => void;

/**
 * Painter for one page. `pageWidth` is the page width at 100% (view units of `t`);
 * the painter scales to whatever box it is asked to fill.
 */
export function annotationPainter(annotations: readonly Annotation[], t: Xform, pageWidth: number, dark: boolean): AnnotationPainter | null {
  if (!annotations.length) return null;
  const marks = annotations.flatMap((a) => marksFor(a, t, dark));
  return (ctx, width) => {
    const k = width / pageWidth;
    ctx.save();
    ctx.scale(k, k);
    for (const m of marks) drawMark(ctx, m);
    ctx.restore();
  };
}

export function drawMark(ctx: CanvasRenderingContext2D, m: Mark): void {
  ctx.save();
  if (m.kind === 'path') {
    ctx.globalAlpha = m.opacity;
    ctx.globalCompositeOperation = m.blend === 'multiply' ? 'multiply' : 'source-over';
    const p = new Path2D(m.d);
    if (m.fill) {
      ctx.fillStyle = m.fill;
      ctx.fill(p);
    }
    if (m.stroke && m.width > 0) {
      ctx.strokeStyle = m.stroke;
      ctx.lineWidth = m.width;
      ctx.lineCap = m.cap ?? 'butt';
      ctx.lineJoin = 'round';
      if (m.dash) ctx.setLineDash([...m.dash]);
      ctx.stroke(p);
    }
  } else drawText(ctx, m);
  ctx.restore();
}

function drawText(ctx: CanvasRenderingContext2D, m: TextMark): void {
  if (!m.text) return;
  ctx.fillStyle = m.color;
  ctx.font = `${m.weight} ${m.size}px ${ANNOTATION_FONT}`;
  if ('letterSpacing' in ctx) (ctx as { letterSpacing: string }).letterSpacing = `${m.tracking * m.size}px`;
  ctx.textBaseline = 'top';
  if (!m.wrap) {
    ctx.textAlign = m.align === 'center' ? 'center' : 'left';
    ctx.textBaseline = 'middle';
    const x = m.align === 'center' ? m.box.x + m.box.w / 2 : m.box.x;
    ctx.fillText(m.text, x, m.box.y + m.box.h / 2 + m.size * 0.04);
    return;
  }
  const lineH = m.size * 1.3;
  const lines = wrapLines(m.text, m.box.w, (s) => ctx.measureText(s).width);
  ctx.beginPath();
  ctx.rect(m.box.x - 1, m.box.y - 1, m.box.w + 2, m.box.h + 2);
  ctx.clip();
  lines.forEach((line, i) => ctx.fillText(line, m.box.x, m.box.y + i * lineH + (lineH - m.size) / 2));
}
