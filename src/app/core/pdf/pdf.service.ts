import { Injectable } from '@angular/core';
import type { PDFDocumentProxy, PDFWorker } from 'pdfjs-dist';

type PdfJs = typeof import('pdfjs-dist');

export class PdfPasswordError extends Error {
  constructor(readonly incorrect: boolean) {
    super(incorrect ? 'Incorrect password' : 'Password required');
    this.name = 'PdfPasswordError';
  }
}

export class PdfInvalidError extends Error {
  constructor(message = 'This file is not a valid PDF') {
    super(message);
    this.name = 'PdfInvalidError';
  }
}

export interface PdfInfo {
  readonly title: string | null;
  readonly author: string | null;
  readonly subject: string | null;
  readonly keywords: string | null;
  readonly producer: string | null;
  readonly pdfVersion: string | null;
}

/**
 * Thin wrapper over PDF.js. The library is lazy-loaded (it is large) and all
 * parsing runs in one shared web worker.
 */
@Injectable({ providedIn: 'root' })
export class PdfService {
  private lib: Promise<PdfJs> | null = null;
  private worker: PDFWorker | null = null;

  private assetUrl(path: string): string {
    return new URL(`pdfjs/${path}`, document.baseURI).href;
  }

  load(): Promise<PdfJs> {
    this.lib ??= import('pdfjs-dist').then((pdfjs) => {
      pdfjs.GlobalWorkerOptions.workerSrc = this.assetUrl('pdf.worker.min.mjs');
      this.worker = new pdfjs.PDFWorker();
      return pdfjs;
    });
    return this.lib;
  }

  /**
   * Open a document. PDF.js transfers `data` to the worker, so callers must
   * pass a buffer they no longer need (or a copy).
   */
  async open(data: Uint8Array, password?: string): Promise<PDFDocumentProxy> {
    const pdfjs = await this.load();
    const task = pdfjs.getDocument({
      data,
      password,
      worker: this.worker ?? undefined,
      cMapUrl: this.assetUrl('cmaps/'),
      cMapPacked: true,
      standardFontDataUrl: this.assetUrl('standard_fonts/'),
      wasmUrl: this.assetUrl('wasm/'),
      iccUrl: this.assetUrl('iccs/'),
    });
    try {
      return await task.promise;
    } catch (error) {
      await task.destroy().catch(() => undefined);
      throw this.mapError(error, pdfjs);
    }
  }

  /** Release a document and its worker-side resources (the shared worker stays up). */
  async close(doc: PDFDocumentProxy): Promise<void> {
    await doc.loadingTask.destroy().catch(() => undefined);
  }

  async info(doc: PDFDocumentProxy): Promise<PdfInfo> {
    const meta = await doc.getMetadata().catch(() => null);
    const info = (meta?.info ?? {}) as Record<string, unknown>;
    const str = (key: string): string | null => {
      const v = info[key];
      return typeof v === 'string' && v.trim() ? v.trim() : null;
    };
    const dcTitle = meta?.metadata?.get('dc:title');
    const dcCreator = meta?.metadata?.get('dc:creator');
    return {
      title: str('Title') ?? (typeof dcTitle === 'string' ? dcTitle : null),
      author: str('Author') ?? (typeof dcCreator === 'string' ? dcCreator : null),
      subject: str('Subject'),
      keywords: str('Keywords'),
      producer: str('Producer'),
      pdfVersion: str('PDFFormatVersion'),
    };
  }

  /** True when none of the first pages has extractable text: probably a scan. */
  async looksScanned(doc: PDFDocumentProxy, sample = 3): Promise<boolean> {
    let chars = 0;
    for (let p = 1; p <= Math.min(sample, doc.numPages); p++) {
      const page = await doc.getPage(p);
      const content = await page.getTextContent();
      for (const item of content.items) if ('str' in item) chars += item.str.trim().length;
      page.cleanup();
      if (chars > 40) return false;
    }
    return true;
  }

  async pageSize(doc: PDFDocumentProxy, pageNumber = 1): Promise<{ width: number; height: number }> {
    const page = await doc.getPage(pageNumber);
    const vp = page.getViewport({ scale: 1 });
    return { width: vp.width, height: vp.height };
  }

  /** Render one page to an image blob at the given pixel width (used for covers). */
  async renderPageToBlob(doc: PDFDocumentProxy, pageNumber: number, pixelWidth: number): Promise<Blob> {
    const page = await doc.getPage(pageNumber);
    const base = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: pixelWidth / base.width });
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(viewport.width);
    canvas.height = Math.round(viewport.height);
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) throw new Error('Canvas 2D is unavailable');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvas, canvasContext: ctx, viewport }).promise;
    page.cleanup();
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/webp', 0.86));
    canvas.width = canvas.height = 0;
    if (!blob) throw new Error('Could not encode the cover image');
    return blob;
  }

  private mapError(error: unknown, pdfjs: PdfJs): Error {
    if (error instanceof pdfjs.PasswordException) {
      return new PdfPasswordError(error.code === pdfjs.PasswordResponses.INCORRECT_PASSWORD);
    }
    if (error instanceof pdfjs.InvalidPDFException) return new PdfInvalidError();
    return error instanceof Error ? error : new Error(String(error));
  }
}
