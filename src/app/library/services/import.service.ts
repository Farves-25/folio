import { Injectable, computed, inject, signal } from '@angular/core';
import { DbService } from '../../core/db/db.service';
import type { Book, Id, PdfFacts } from '../../core/models';
import { PdfInvalidError, PdfPasswordError, PdfService } from '../../core/pdf/pdf.service';
import { PersistenceService } from '../../core/persistence/persistence.service';
import { StorageService } from '../../core/platform/storage.service';
import { AppStore } from '../../core/store/app-store';
import { cleanTitle } from '../../core/util/format';
import { newId } from '../../core/util/id';
import { ToastService } from '../../shared/services/toast.service';
import { COVER_WIDTH_PX, LibraryService } from './library.service';

export type ImportStatus = 'queued' | 'reading' | 'parsing' | 'cover' | 'saving' | 'done' | 'duplicate' | 'error';

export interface ImportJob {
  readonly id: string;
  readonly name: string;
  readonly size: number;
  readonly status: ImportStatus;
  /** 0–1 */
  readonly progress: number;
  readonly message: string;
  readonly bookId: Id | null;
}

const FINISHED: readonly ImportStatus[] = ['done', 'duplicate', 'error'];
const MAX_FILE_BYTES = 1024 * 1024 * 1024; // 1 GB

export function isPdfFile(file: File): boolean {
  return file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
}

/** Hex SHA-256, used as the content address of a PDF. */
export async function sha256Hex(data: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', data);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Import pipeline: read → hash (dedupe) → parse with PDF.js → render cover →
 * save blob + cover → add the book to the store and flush immediately.
 * Files are processed one at a time to keep memory flat with big PDFs.
 */
@Injectable({ providedIn: 'root' })
export class ImportService {
  private readonly store = inject(AppStore);
  private readonly db = inject(DbService);
  private readonly pdf = inject(PdfService);
  private readonly toast = inject(ToastService);
  private readonly storage = inject(StorageService);
  private readonly persistence = inject(PersistenceService);
  private readonly library = inject(LibraryService);

  private readonly _jobs = signal<readonly ImportJob[]>([]);
  readonly jobs = this._jobs.asReadonly();
  readonly busy = computed(() => this._jobs().some((j) => !FINISHED.includes(j.status)));
  readonly overall = computed(() => {
    const jobs = this._jobs();
    if (!jobs.length) return { done: 0, total: 0, progress: 0 };
    const done = jobs.filter((j) => FINISHED.includes(j.status)).length;
    const progress = jobs.reduce((sum, j) => sum + j.progress, 0) / jobs.length;
    return { done, total: jobs.length, progress };
  });

  private readonly files = new Map<string, File>();
  private running = false;

  /** Open the system file picker (works from shortcuts and buttons alike). */
  pick(): void {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'application/pdf,.pdf';
    input.multiple = true;
    input.addEventListener('change', () => {
      if (input.files?.length) this.import([...input.files]);
    });
    input.click();
  }

  import(files: readonly File[]): void {
    const pdfs = files.filter(isPdfFile);
    const skipped = files.length - pdfs.length;
    if (skipped > 0) {
      this.toast.show(skipped === 1 ? `Skipped 1 file that isn’t a PDF` : `Skipped ${skipped} files that aren’t PDFs`);
    }
    if (!pdfs.length) return;
    // Clear finished jobs from a previous batch.
    if (!this.busy()) this._jobs.set([]);
    const jobs = pdfs.map<ImportJob>((file) => {
      const id = newId();
      this.files.set(id, file);
      return { id, name: file.name, size: file.size, status: 'queued', progress: 0, message: 'Waiting…', bookId: null };
    });
    this._jobs.update((list) => [...list, ...jobs]);
    void this.drain();
  }

  clearFinished(): void {
    this._jobs.update((list) => list.filter((j) => !FINISHED.includes(j.status)));
  }

  private async drain(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      let next: ImportJob | undefined;
      while ((next = this._jobs().find((j) => j.status === 'queued'))) {
        const file = this.files.get(next.id);
        if (file) await this.process(next.id, file);
        this.files.delete(next.id);
      }
    } finally {
      this.running = false;
      void this.storage.refresh();
      this.summarise();
    }
  }

  private summarise(): void {
    const jobs = this._jobs();
    const added = jobs.filter((j) => j.status === 'done').length;
    const failed = jobs.filter((j) => j.status === 'error').length;
    if (added && !failed) this.toast.success(added === 1 ? 'Added 1 book to your library' : `Added ${added} books to your library`);
    else if (failed) this.toast.error(`${failed} file${failed === 1 ? '' : 's'} could not be imported`);
  }

  private async process(jobId: string, file: File): Promise<void> {
    const set = (patch: Partial<ImportJob>): void =>
      this._jobs.update((list) => list.map((j) => (j.id === jobId ? { ...j, ...patch } : j)));

    try {
      if (file.size > MAX_FILE_BYTES) throw new Error('Files over 1 GB are not supported');
      if (file.size === 0) throw new PdfInvalidError('The file is empty');

      set({ status: 'reading', message: 'Reading file…', progress: 0.02 });
      const buffer = await readWithProgress(file, (p) => set({ progress: 0.02 + p * 0.38 }));

      set({ message: 'Checking for duplicates…', progress: 0.42 });
      const fileId = await sha256Hex(buffer);
      const existing = this.store.library.booksWithFile(fileId)[0];
      if (existing) {
        set({ status: 'duplicate', progress: 1, message: 'Already in your library', bookId: existing.id });
        this.toast.show(`“${existing.title}” is already in your library`, {
          action: { label: 'Add copy', run: () => void this.library.duplicate(existing.id) },
        });
        return;
      }

      // Keep a Blob for storage; PDF.js takes ownership of (detaches) the buffer.
      const blob = new Blob([buffer], { type: 'application/pdf' });
      set({ status: 'parsing', message: 'Reading PDF structure…', progress: 0.5 });

      const now = Date.now();
      const facts: { -readonly [K in keyof PdfFacts]: PdfFacts[K] } = {
        encrypted: false,
        scanned: false,
        hasOutline: false,
        pageWidth: 612,
        pageHeight: 792,
      };
      let title = cleanTitle(null, file.name);
      let author = '';
      let description = '';
      let pageCount = 0;
      let cover: Blob | null = null;

      try {
        const doc = await this.pdf.open(new Uint8Array(buffer));
        try {
          const info = await this.pdf.info(doc);
          title = cleanTitle(info.title, file.name);
          author = info.author ?? '';
          description = info.subject ?? '';
          pageCount = doc.numPages;
          if (info.producer) facts.producer = info.producer;
          if (info.pdfVersion) facts.pdfVersion = info.pdfVersion;
          const size = await this.pdf.pageSize(doc, 1);
          facts.pageWidth = size.width;
          facts.pageHeight = size.height;
          facts.hasOutline = ((await doc.getOutline().catch(() => null)) ?? []).length > 0;
          facts.scanned = await this.pdf.looksScanned(doc).catch(() => false);

          set({ status: 'cover', message: 'Drawing cover…', progress: 0.72 });
          cover = await this.pdf.renderPageToBlob(doc, 1, COVER_WIDTH_PX).catch(() => null);
        } finally {
          await this.pdf.close(doc);
        }
      } catch (error) {
        if (!(error instanceof PdfPasswordError)) throw error;
        // Keep locked PDFs: the reader asks for the password and fills in the rest.
        facts.encrypted = true;
      }

      set({ status: 'saving', message: 'Saving…', progress: 0.88 });
      const id = newId();
      await this.db.putFile({ id: fileId, blob, size: file.size, addedAt: now });
      if (cover) await this.db.putCover({ bookId: id, blob: cover, updatedAt: now });

      const shelf = this.store.library.view().shelf;
      const book: Book = {
        id,
        fileId,
        fileName: file.name,
        fileSize: file.size,
        title,
        author,
        description,
        tags: [],
        // Importing while a collection is open files the book there.
        collectionIds: shelf.kind === 'collection' ? [shelf.id] : [],
        favorite: shelf.kind === 'favorites',
        pageCount,
        progress: { page: 1, maxPage: 1, percent: 0, finishedAt: null },
        cover: cover ? { kind: 'page', page: 1 } : { kind: 'generated' },
        coverVersion: 1,
        pdf: facts,
        addedAt: now,
        createdAt: now,
        updatedAt: now,
        lastOpenedAt: null,
        deletedAt: null,
      };
      this.store.library.addBook(book);
      await this.persistence.flush('library');
      set({
        status: 'done',
        progress: 1,
        bookId: id,
        message: facts.encrypted ? 'Added (password protected)' : facts.scanned ? 'Added (scanned, no text layer)' : 'Added',
      });
    } catch (error) {
      set({ status: 'error', progress: 1, message: describeError(error) });
    }
  }
}

function describeError(error: unknown): string {
  if (error instanceof PdfInvalidError) return error.message;
  if (error instanceof DOMException && error.name === 'QuotaExceededError') return 'Not enough storage space';
  if (error instanceof Error && /quota/i.test(error.message)) return 'Not enough storage space';
  if (error instanceof Error) return error.message;
  return 'Unknown error';
}

/** Read a File into memory, reporting progress (0–1) for large files. */
async function readWithProgress(file: File, onProgress: (p: number) => void): Promise<ArrayBuffer> {
  if (!file.stream || file.size < 4 * 1024 * 1024) {
    const buf = await file.arrayBuffer();
    onProgress(1);
    return buf;
  }
  const out = new Uint8Array(file.size);
  const reader = file.stream().getReader();
  let offset = 0;
  let lastReport = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    out.set(value, offset);
    offset += value.byteLength;
    const p = offset / file.size;
    if (p - lastReport > 0.02) {
      lastReport = p;
      onProgress(p);
    }
  }
  onProgress(1);
  return out.buffer;
}
