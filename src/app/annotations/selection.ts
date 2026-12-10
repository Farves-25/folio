import type { PdfRect } from '../core/models';
import type { PageSize } from '../reader/reader-session';
import { type ViewRect, invert, viewToPdfRect } from './geometry';

/** The part of a text selection that lies on one page. */
export interface PageSelection {
  readonly page: number;
  readonly text: string;
  /** One rect per line, PDF user space. */
  readonly rects: readonly PdfRect[];
}

/** Collapse whitespace the text layer adds between spans and lines. */
export function cleanText(s: string): string {
  return s
    .replace(/­/g, '')
    .replace(/-\s*\n\s*/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Merge the many span/text rects of a selection into one rect per line. */
export function mergeLineRects(rects: readonly ViewRect[]): ViewRect[] {
  const usable = rects.filter((r) => r.w > 0.5 && r.h > 0.5);
  if (!usable.length) return [];
  const heights = usable.map((r) => r.h).sort((a, b) => a - b);
  const median = heights[Math.floor(heights.length / 2)] ?? 10;
  const lines: { x1: number; y1: number; x2: number; y2: number }[] = [];
  for (const r of [...usable].filter((r) => r.h <= median * 3.5).sort((a, b) => a.y - b.y || a.x - b.x)) {
    const line = lines.find((l) => {
      const overlap = Math.min(l.y2, r.y + r.h) - Math.max(l.y1, r.y);
      const gap = Math.max(r.x - l.x2, l.x1 - (r.x + r.w));
      return overlap >= Math.min(l.y2 - l.y1, r.h) * 0.6 && gap < Math.max(l.y2 - l.y1, r.h) * 1.5;
    });
    if (line) {
      line.x1 = Math.min(line.x1, r.x);
      line.y1 = Math.min(line.y1, r.y);
      line.x2 = Math.max(line.x2, r.x + r.w);
      line.y2 = Math.max(line.y2, r.y + r.h);
    } else lines.push({ x1: r.x, y1: r.y, x2: r.x + r.w, y2: r.y + r.h });
  }
  return lines.map((l) => ({ x: l.x1, y: l.y1, w: l.x2 - l.x1, h: l.y2 - l.y1 }));
}

/**
 * Split the window selection by page and convert it to PDF user space.
 * Pages are found as `fo-page-view[data-page]` elements under `root`.
 */
export function selectionByPage(range: Range, root: ParentNode, sizeOf: (page: number) => PageSize): PageSelection[] {
  const out: PageSelection[] = [];
  for (const el of Array.from(root.querySelectorAll<HTMLElement>('fo-page-view[data-page]'))) {
    const layer = el.querySelector<HTMLElement>('.textLayer');
    if (!layer || !range.intersectsNode(layer)) continue;
    const sub = range.cloneRange();
    if (!layer.contains(range.startContainer)) sub.setStart(layer, 0);
    if (!layer.contains(range.endContainer)) sub.setEnd(layer, layer.childNodes.length);
    const text = cleanText(rangeText(sub));
    if (!text) continue;
    const page = Number(el.dataset['page']);
    const size = sizeOf(page);
    const box = el.getBoundingClientRect();
    const k = size.width / (box.width || 1);
    const view = Array.from(sub.getClientRects())
      .map((r): ViewRect => {
        // Clip to the page: selections can overhang it.
        const x1 = Math.max(r.left, box.left);
        const y1 = Math.max(r.top, box.top);
        const x2 = Math.min(r.right, box.right);
        const y2 = Math.min(r.bottom, box.bottom);
        return { x: (x1 - box.left) * k, y: (y1 - box.top) * k, w: (x2 - x1) * k, h: (y2 - y1) * k };
      })
      .filter((r) => r.w > 0 && r.h > 0);
    const inv = invert(size.transform);
    const rects = mergeLineRects(view).map((r) => viewToPdfRect(inv, r));
    if (rects.length) out.push({ page, text, rects });
  }
  return out;
}

/** Text of a range in the text layer: line breaks (<br>) count as spaces. */
function rangeText(range: Range): string {
  const frag = range.cloneContents();
  frag.querySelectorAll('br').forEach((br) => br.replaceWith(' '));
  frag.querySelectorAll('.endOfContent').forEach((el) => el.remove());
  return frag.textContent ?? '';
}
