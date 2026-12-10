import type { PDFDocumentProxy } from 'pdfjs-dist';
import type { AnnotationPainter } from '../paint';

const CONTAINER_ID = 'fo-print';
/** 150 dpi: sharp on paper without exhausting memory on long books. */
const PRINT_SCALE = 150 / 72;

export interface PrintOptions {
  readonly doc: PDFDocumentProxy;
  readonly pages: readonly number[];
  readonly painterFor: (page: number) => AnnotationPainter | null;
  readonly onProgress?: (done: number, total: number) => void;
  readonly signal?: AbortSignal;
}

/** Parse "1-3, 7, 10-" style ranges into page numbers. */
export function parsePageRange(input: string, numPages: number): number[] {
  const pages = new Set<number>();
  for (const part of input.split(',')) {
    const m = part.trim().match(/^(\d*)\s*(?:-\s*(\d*))?$/);
    if (!m || (!m[1] && !m[2])) continue;
    const hasDash = part.includes('-');
    const a = m[1] ? Number(m[1]) : 1;
    const b = hasDash ? (m[2] ? Number(m[2]) : numPages) : a;
    for (let p = Math.max(1, Math.min(a, b)); p <= Math.min(numPages, Math.max(a, b)); p++) pages.add(p);
  }
  return [...pages].sort((x, y) => x - y);
}

/**
 * Render the pages (with annotations, in normal colours) to images in a
 * print-only container and open the print dialog.
 */
export async function printPages(opts: PrintOptions): Promise<void> {
  document.getElementById(CONTAINER_ID)?.remove();
  const container = document.createElement('div');
  container.id = CONTAINER_ID;
  const urls: string[] = [];
  const style = document.createElement('style');
  style.textContent = `
    @media screen { #${CONTAINER_ID} { display: none; } }
    @media print {
      @page { margin: 0; }
      body > *:not(#${CONTAINER_ID}) { display: none !important; }
      #${CONTAINER_ID} { display: block; }
      #${CONTAINER_ID} img { display: block; width: 100%; height: 100vh; object-fit: contain; break-after: page; }
      #${CONTAINER_ID} img:last-child { break-after: auto; }
    }`;
  container.append(style);
  const cleanup = (): void => {
    container.remove();
    for (const u of urls) URL.revokeObjectURL(u);
  };
  try {
    let done = 0;
    for (const n of opts.pages) {
      if (opts.signal?.aborted) throw new DOMException('Print cancelled', 'AbortError');
      const page = await opts.doc.getPage(n);
      const viewport = page.getViewport({ scale: PRINT_SCALE });
      const canvas = document.createElement('canvas');
      canvas.width = Math.floor(viewport.width);
      canvas.height = Math.floor(viewport.height);
      const ctx = canvas.getContext('2d', { alpha: false });
      if (!ctx) continue;
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvas, canvasContext: ctx, viewport }).promise;
      opts.painterFor(n)?.(ctx, canvas.width, canvas.height);
      const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/jpeg', 0.92));
      canvas.width = canvas.height = 0;
      if (!blob) continue;
      const url = URL.createObjectURL(blob);
      urls.push(url);
      const img = new Image();
      img.src = url;
      img.alt = `Page ${n}`;
      container.append(img);
      opts.onProgress?.(++done, opts.pages.length);
    }
    document.body.append(container);
    await Promise.all([...container.querySelectorAll('img')].map((img) => img.decode().catch(() => undefined)));
    window.addEventListener('afterprint', cleanup, { once: true });
    window.print();
    // Some browsers return from print() before the dialog closes; afterprint cleans up then.
    setTimeout(() => {
      if (!document.getElementById(CONTAINER_ID)) return;
      if (!matchMedia('print').matches) cleanup();
    }, 60_000);
  } catch (error) {
    cleanup();
    throw error;
  }
}
