import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist';
import { DARK_INK, DARK_PAPER } from './paper';

type PdfJs = typeof import('pdfjs-dist');

export interface RenderedPage {
  readonly page: number;
  /** Device pixels. */
  readonly width: number;
  readonly height: number;
  readonly dark: boolean;
  readonly canvas: HTMLCanvasElement;
}

interface Job {
  readonly key: string;
  readonly page: number;
  readonly width: number;
  readonly dark: boolean;
  priority: number;
  readonly promise: Promise<RenderedPage>;
  readonly resolve: (r: RenderedPage) => void;
  readonly reject: (e: unknown) => void;
  cancel: (() => void) | null;
}

interface PxRect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

export class RenderCancelled extends Error {
  constructor() {
    super('Render cancelled');
    this.name = 'RenderCancelled';
  }
}

/** Requests at or above this priority (thumbnails) are never pruned by the page views. */
export const BACKGROUND_PRIORITY = 8;

/** Largest canvas we render a page into (pixels). Beyond this zoom gets softer, not slower. */
export const MAX_PAGE_PIXELS = 16_000_000;

/**
 * Renders PDF pages to off-screen canvases, with an LRU cache bounded by pixel
 * count and a prioritised queue (visible pages first, neighbours next,
 * thumbnails last). Pages for the dark theme are "smart-inverted": text and
 * vector art flip to light-on-charcoal while photos and figures keep their
 * natural colours.
 */
export class PageRenderer {
  private readonly cache = new Map<string, RenderedPage>();
  private pixels = 0;
  private readonly queue: Job[] = [];
  private readonly running = new Set<Job>();
  private readonly imageRects = new Map<number, Promise<number[][]>>();
  private disposed = false;

  constructor(
    private readonly pdfjs: PdfJs,
    private readonly doc: PDFDocumentProxy,
    private readonly budgetPixels = 56_000_000,
    private readonly concurrency = 2,
  ) {}

  static key(page: number, width: number, dark: boolean): string {
    return `${page}|${width}|${dark ? 'd' : 'n'}`;
  }

  /** Exact cached render, refreshed as most-recently used. */
  peek(page: number, width: number, dark: boolean): RenderedPage | null {
    const key = PageRenderer.key(page, width, dark);
    const hit = this.cache.get(key);
    if (!hit) return null;
    this.cache.delete(key);
    this.cache.set(key, hit);
    return hit;
  }

  /** Closest cached render of the page (any size), for an instant placeholder. */
  peekNear(page: number, width: number, dark: boolean): RenderedPage | null {
    let best: RenderedPage | null = null;
    for (const r of this.cache.values()) {
      if (r.page !== page || r.dark !== dark) continue;
      if (!best || Math.abs(Math.log(r.width / width)) < Math.abs(Math.log(best.width / width))) best = r;
    }
    return best;
  }

  request(page: number, width: number, dark: boolean, priority: number): Promise<RenderedPage> {
    const w = Math.max(8, Math.round(width));
    const key = PageRenderer.key(page, w, dark);
    const hit = this.peek(page, w, dark);
    if (hit) return Promise.resolve(hit);
    const existing = this.queue.find((j) => j.key === key) ?? [...this.running].find((j) => j.key === key);
    if (existing) {
      existing.priority = Math.min(existing.priority, priority);
      return existing.promise;
    }
    let resolve!: (r: RenderedPage) => void;
    let reject!: (e: unknown) => void;
    const promise = new Promise<RenderedPage>((res, rej) => {
      resolve = res;
      reject = rej;
    });
    // Unobserved cancellations must not surface as unhandled rejections.
    promise.catch(() => undefined);
    this.queue.push({ key, page, width: w, dark, priority, promise, resolve, reject, cancel: null });
    this.pump();
    return promise;
  }

  /**
   * Drop queued page renders that are no longer wanted. Background work
   * (thumbnails, priority >= BACKGROUND_PRIORITY) is kept; running renders finish.
   */
  prune(keep: (page: number, width: number) => boolean): void {
    for (let i = this.queue.length - 1; i >= 0; i--) {
      const job = this.queue[i];
      if (job && job.priority < BACKGROUND_PRIORITY && !keep(job.page, job.width)) {
        this.queue.splice(i, 1);
        job.reject(new RenderCancelled());
      }
    }
  }

  /** Forget renders (e.g. after the page theme changed). */
  clear(): void {
    for (const r of this.cache.values()) r.canvas.width = r.canvas.height = 0;
    this.cache.clear();
    this.pixels = 0;
  }

  dispose(): void {
    this.disposed = true;
    for (const job of this.queue) job.reject(new RenderCancelled());
    this.queue.length = 0;
    for (const job of this.running) job.cancel?.();
    this.clear();
  }

  // ─── internals ──────────────────────────────────────────────────────────

  private pump(): void {
    while (!this.disposed && this.running.size < this.concurrency && this.queue.length) {
      this.queue.sort((a, b) => a.priority - b.priority);
      const job = this.queue.shift();
      if (!job) break;
      this.running.add(job);
      this.run(job)
        .then(job.resolve, job.reject)
        .finally(() => {
          this.running.delete(job);
          this.pump();
        });
    }
  }

  private async run(job: Job): Promise<RenderedPage> {
    const page = await this.doc.getPage(job.page);
    if (this.disposed) throw new RenderCancelled();
    const base = page.getViewport({ scale: 1 });
    let scale = job.width / base.width;
    if (base.width * scale * base.height * scale > MAX_PAGE_PIXELS) {
      scale = Math.sqrt(MAX_PAGE_PIXELS / (base.width * base.height));
    }
    const viewport = page.getViewport({ scale });
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(viewport.width));
    canvas.height = Math.max(1, Math.round(viewport.height));
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) throw new Error('Canvas 2D is unavailable');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    const task = page.render({ canvas, canvasContext: ctx, viewport });
    job.cancel = () => task.cancel();
    try {
      await task.promise;
    } catch (error) {
      canvas.width = canvas.height = 0;
      if (error instanceof this.pdfjs.RenderingCancelledException) throw new RenderCancelled();
      throw error;
    } finally {
      job.cancel = null;
    }
    let out = canvas;
    if (job.dark) {
      const rects = await this.imageRectsFor(job.page, page);
      out = smartInvert(
        canvas,
        rects.map(([x1 = 0, y1 = 0, x2 = 0, y2 = 0]) => {
          const [ax = 0, ay = 0] = viewport.convertToViewportPoint(x1, y1) as number[];
          const [bx = 0, by = 0] = viewport.convertToViewportPoint(x2, y2) as number[];
          return toPx([ax, ay, bx, by]);
        }),
      );
      canvas.width = canvas.height = 0;
    }
    const result: RenderedPage = { page: job.page, width: job.width, height: out.height, dark: job.dark, canvas: out };
    this.store(job.key, result);
    return result;
  }

  private store(key: string, r: RenderedPage): void {
    this.cache.set(key, r);
    this.pixels += r.canvas.width * r.canvas.height;
    for (const [k, old] of this.cache) {
      if (this.pixels <= this.budgetPixels || k === key) break;
      this.cache.delete(k);
      this.pixels -= old.canvas.width * old.canvas.height;
      old.canvas.width = old.canvas.height = 0;
    }
  }

  /**
   * Bounding boxes (PDF user space) of raster images on a page, found by
   * replaying the transform stack of its operator list. Scans that fill the
   * page are left out so they invert like text.
   */
  private imageRectsFor(pageNumber: number, page: PDFPageProxy): Promise<number[][]> {
    let pending = this.imageRects.get(pageNumber);
    if (!pending) {
      pending = page
        .getOperatorList()
        .then((list) => findImageRects(this.pdfjs, list.fnArray, list.argsArray, page.view))
        .catch(() => []);
      this.imageRects.set(pageNumber, pending);
    }
    return pending;
  }
}

type Matrix = [number, number, number, number, number, number];

function multiply(m: Matrix, n: readonly number[]): Matrix {
  const [a, b, c, d, e, f] = m;
  const [a2 = 1, b2 = 0, c2 = 0, d2 = 1, e2 = 0, f2 = 0] = n;
  return [a * a2 + c * b2, b * a2 + d * b2, a * c2 + c * d2, b * c2 + d * d2, a * e2 + c * f2 + e, b * e2 + d * f2 + f];
}

function isMatrix(v: unknown): v is number[] {
  return Array.isArray(v) && v.length === 6 && v.every((n) => typeof n === 'number');
}

export function findImageRects(pdfjs: PdfJs, fnArray: readonly number[], argsArray: readonly unknown[], view: readonly number[]): number[][] {
  const OPS = pdfjs.OPS;
  const stack: Matrix[] = [];
  let ctm: Matrix = [1, 0, 0, 1, 0, 0];
  const rects: number[][] = [];
  const pageArea = Math.abs(((view[2] ?? 0) - (view[0] ?? 0)) * ((view[3] ?? 0) - (view[1] ?? 0))) || 1;
  for (let i = 0; i < fnArray.length; i++) {
    const fn = fnArray[i];
    const args = argsArray[i];
    switch (fn) {
      case OPS.save:
        stack.push(ctm);
        break;
      case OPS.restore:
        ctm = stack.pop() ?? ctm;
        break;
      case OPS.transform:
        if (Array.isArray(args)) ctm = multiply(ctm, args as number[]);
        break;
      case OPS.paintFormXObjectBegin: {
        stack.push(ctm);
        const m = Array.isArray(args) ? args[0] : null;
        if (isMatrix(m)) ctm = multiply(ctm, m);
        break;
      }
      case OPS.paintFormXObjectEnd:
        ctm = stack.pop() ?? ctm;
        break;
      case OPS.beginGroup: {
        stack.push(ctm);
        const group: unknown = Array.isArray(args) ? args[0] : null;
        const m = group && typeof group === 'object' && 'matrix' in group ? (group as { matrix: unknown }).matrix : null;
        if (isMatrix(m)) ctm = multiply(ctm, m);
        break;
      }
      case OPS.endGroup:
        ctm = stack.pop() ?? ctm;
        break;
      case OPS.paintImageXObject:
      case OPS.paintInlineImageXObject: {
        // Images paint into the unit square of the current transform.
        const pts = [
          [0, 0],
          [1, 0],
          [0, 1],
          [1, 1],
        ].map(([x = 0, y = 0]) => [ctm[0] * x + ctm[2] * y + ctm[4], ctm[1] * x + ctm[3] * y + ctm[5]]);
        const xs = pts.map((p) => p[0] ?? 0);
        const ys = pts.map((p) => p[1] ?? 0);
        const r = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
        const area = ((r[2] ?? 0) - (r[0] ?? 0)) * ((r[3] ?? 0) - (r[1] ?? 0));
        if (area > pageArea * 0.0004 && area < pageArea * 0.8) rects.push(r);
        break;
      }
    }
  }
  return rects;
}

function toPx(r: number[]): PxRect {
  const [x1 = 0, y1 = 0, x2 = 0, y2 = 0] = r;
  const x = Math.floor(Math.min(x1, x2));
  const y = Math.floor(Math.min(y1, y2));
  return { x, y, w: Math.ceil(Math.max(x1, x2)) - x, h: Math.ceil(Math.max(y1, y2)) - y };
}

/** Invert text/line art to light-on-charcoal, then paint photos back untouched. */
export function smartInvert(src: HTMLCanvasElement, keep: readonly PxRect[]): HTMLCanvasElement {
  const out = document.createElement('canvas');
  out.width = src.width;
  out.height = src.height;
  const ctx = out.getContext('2d', { alpha: false });
  if (!ctx) return src;
  const filters = supportsCanvasFilter(ctx);
  if (filters) {
    ctx.filter = 'invert(1) hue-rotate(180deg)';
    ctx.drawImage(src, 0, 0);
    ctx.filter = 'none';
  } else {
    const c = src.getContext('2d');
    const img = c?.getImageData(0, 0, src.width, src.height);
    if (img) {
      const d = img.data;
      for (let i = 0; i < d.length; i += 4) {
        d[i] = 255 - (d[i] ?? 0);
        d[i + 1] = 255 - (d[i + 1] ?? 0);
        d[i + 2] = 255 - (d[i + 2] ?? 0);
      }
      ctx.putImageData(img, 0, 0);
    }
  }
  // Pure black → charcoal paper; pure white → soft ink.
  ctx.globalCompositeOperation = 'lighten';
  ctx.fillStyle = DARK_PAPER;
  ctx.fillRect(0, 0, out.width, out.height);
  ctx.globalCompositeOperation = 'darken';
  ctx.fillStyle = DARK_INK;
  ctx.fillRect(0, 0, out.width, out.height);
  ctx.globalCompositeOperation = 'source-over';
  if (keep.length) {
    if (filters) ctx.filter = 'brightness(0.86)';
    for (const r of keep) {
      const x = Math.max(0, r.x);
      const y = Math.max(0, r.y);
      const w = Math.min(src.width - x, r.w);
      const h = Math.min(src.height - y, r.h);
      if (w > 1 && h > 1) ctx.drawImage(src, x, y, w, h, x, y, w, h);
    }
    if (filters) ctx.filter = 'none';
  }
  return out;
}

/** Safari < 18 has no canvas filters. */
function supportsCanvasFilter(ctx: CanvasRenderingContext2D): boolean {
  return typeof (ctx as { filter?: unknown }).filter === 'string';
}
