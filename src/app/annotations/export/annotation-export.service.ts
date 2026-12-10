import { Injectable, inject, signal } from '@angular/core';
import { DbService } from '../../core/db/db.service';
import type { Book } from '../../core/models';
import { ReaderController } from '../../reader/reader-controller';
import { ReaderSession } from '../../reader/reader-session';
import { ToastService } from '../../shared/services/toast.service';
import { AnnotationService } from '../annotation.service';
import { annotationPainter } from '../paint';
import { annotationsToMarkdown } from './markdown-export';

export type ExportFormat = 'pdf-annotations' | 'pdf-flatten' | 'markdown' | 'print';

/** Turns the open book's annotations into files (PDF, Markdown) or a print job. */
@Injectable()
export class AnnotationExportService {
  private readonly session = inject(ReaderSession);
  private readonly ctrl = inject(ReaderController);
  private readonly svc = inject(AnnotationService);
  private readonly db = inject(DbService);
  private readonly toast = inject(ToastService);

  readonly dialogOpen = signal(false);
  /** Progress message while working, else null. */
  readonly busy = signal<string | null>(null);
  private abort: AbortController | null = null;

  open(): void {
    this.dialogOpen.set(true);
  }

  cancel(): void {
    this.abort?.abort();
  }

  async run(format: ExportFormat, printPages: readonly number[] = []): Promise<boolean> {
    const book = this.ctrl.book();
    if (!book || this.busy()) return false;
    try {
      switch (format) {
        case 'markdown':
          this.exportMarkdown(book);
          return true;
        case 'print':
          return await this.print(printPages);
        default:
          return await this.exportPdf(book, format === 'pdf-flatten' ? 'flatten' : 'annotations');
      }
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return false;
      console.error('[Folio] export failed', error);
      const { EncryptedPdfError } = await import('./pdf-export');
      this.toast.show(error instanceof EncryptedPdfError ? `${error.message} Use Print or Markdown instead.` : 'Export failed. The PDF may be damaged.', {
        kind: 'error',
      });
      return false;
    } finally {
      this.busy.set(null);
      this.abort = null;
    }
  }

  private exportMarkdown(book: Book): void {
    const md = annotationsToMarkdown(book, this.svc.forBook(book.id), {
      chapterAt: (p) => this.session.chapterAt(p)?.title ?? null,
    });
    download(new Blob([md], { type: 'text/markdown;charset=utf-8' }), `${fileStem(book)} - notes.md`);
    this.toast.success('Markdown summary downloaded');
  }

  private async exportPdf(book: Book, mode: 'annotations' | 'flatten'): Promise<boolean> {
    this.busy.set('Preparing PDF…');
    const file = await this.db.getFile(book.fileId);
    if (!file) throw new Error('missing file');
    const { exportAnnotatedPdf } = await import('./pdf-export');
    const bytes = await exportAnnotatedPdf(new Uint8Array(await file.blob.arrayBuffer()), this.svc.forBook(book.id), mode);
    download(new Blob([bytes as BlobPart], { type: 'application/pdf' }), `${fileStem(book)} (${mode === 'flatten' ? 'flattened' : 'annotated'}).pdf`);
    this.toast.success(mode === 'flatten' ? 'Flattened PDF downloaded' : 'PDF with annotations downloaded');
    return true;
  }

  private async print(pages: readonly number[]): Promise<boolean> {
    const doc = this.session.doc();
    const bookId = this.ctrl.bookId();
    if (!doc || !pages.length) return false;
    this.abort = new AbortController();
    const { printPages } = await import('./print');
    this.busy.set(`Rendering page 1 of ${pages.length}…`);
    await printPages({
      doc,
      pages,
      signal: this.abort.signal,
      painterFor: (p) => {
        const size = this.session.sizeOf(p);
        return annotationPainter(this.svc.forPage(bookId, p), size.transform, size.width, false);
      },
      onProgress: (done, total) => this.busy.set(`Rendering page ${Math.min(done + 1, total)} of ${total}…`),
    });
    return true;
  }
}

function fileStem(book: Book): string {
  return (book.title || book.fileName.replace(/\.pdf$/i, '')).replace(/[\\/:*?"<>|]+/g, ' ').trim().slice(0, 120) || 'book';
}

export function download(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.rel = 'noopener';
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}
