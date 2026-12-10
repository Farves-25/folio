import { Injectable, inject } from '@angular/core';
import { Router } from '@angular/router';
import { DbService } from '../../core/db/db.service';
import type { Book, Id } from '../../core/models';
import { PdfService } from '../../core/pdf/pdf.service';
import { PersistenceService } from '../../core/persistence/persistence.service';
import { StorageService } from '../../core/platform/storage.service';
import { AppStore } from '../../core/store/app-store';
import { newId } from '../../core/util/id';
import { ToastService } from '../../shared/services/toast.service';
import { CoverService } from './cover.service';

/** How long a deleted book can be restored from the undo toast. */
export const UNDO_WINDOW_MS = 9000;
export const COVER_WIDTH_PX = 480;

/**
 * Library operations that span the store, binary assets and the UI
 * (delete with undo, duplicate, cover changes, opening books).
 */
@Injectable({ providedIn: 'root' })
export class LibraryService {
  private readonly store = inject(AppStore);
  private readonly db = inject(DbService);
  private readonly pdf = inject(PdfService);
  private readonly covers = inject(CoverService);
  private readonly toast = inject(ToastService);
  private readonly storage = inject(StorageService);
  private readonly persistence = inject(PersistenceService);
  private readonly router = inject(Router);

  open(bookId: Id): void {
    void this.router.navigate(['/read', bookId]);
  }

  /** Soft-delete, offer Undo, purge for real when the toast expires. */
  delete(ids: readonly Id[]): void {
    const books = ids.map((id) => this.store.library.book(id)).filter((b): b is Book => !!b);
    if (!books.length) return;
    this.store.library.softDelete(ids);
    const label = books.length === 1 ? `“${books[0]?.title}”` : `${books.length} books`;
    this.toast.show(`Deleted ${label}`, {
      action: { label: 'Undo', run: () => this.store.library.restore(ids) },
      duration: UNDO_WINDOW_MS,
      onExpire: () => void this.purge(ids),
    });
  }

  /**
   * Remove books and everything that belongs to them. Runs after the undo window,
   * or at startup for books whose window passed while the app was closed.
   */
  async purge(ids: readonly Id[]): Promise<void> {
    const books = ids.map((id) => this.store.library.anyBook(id)).filter((b): b is Book => !!b && b.deletedAt !== null);
    if (!books.length) return;
    const bookIds = books.map((b) => b.id);
    this.store.library.purge(bookIds);
    this.store.reader.removeBooks(bookIds);
    this.store.annotations.removeBooks(bookIds);
    this.store.notes.removeBooks(bookIds);
    this.store.study.removeBooks(bookIds);
    await this.persistence.flushAll();
    for (const b of books) {
      this.covers.forget(b.id);
      await this.db.deleteCover(b.id);
      await this.db.deleteFileIfUnused(b.fileId);
    }
    void this.storage.refresh();
  }

  async duplicate(id: Id): Promise<Id | null> {
    const src = this.store.library.book(id);
    if (!src) return null;
    const now = Date.now();
    const copy: Book = {
      ...src,
      id: newId(),
      title: `${src.title} (copy)`,
      favorite: false,
      progress: { page: 1, maxPage: 1, percent: 0, finishedAt: null },
      lastOpenedAt: null,
      deletedAt: null,
      addedAt: now,
      createdAt: now,
      updatedAt: now,
    };
    const cover = await this.db.getCover(src.id);
    if (cover) await this.db.putCover({ bookId: copy.id, blob: cover.blob, updatedAt: now });
    this.store.library.addBook(copy);
    await this.persistence.flush('library');
    this.toast.success(`Duplicated “${src.title}”`);
    return copy.id;
  }

  async setCoverFromPage(id: Id, page: number, password?: string): Promise<void> {
    const book = this.store.library.book(id);
    if (!book) return;
    const file = await this.db.getFile(book.fileId);
    if (!file) throw new Error('The PDF file is missing from storage');
    const doc = await this.pdf.open(new Uint8Array(await file.blob.arrayBuffer()), password);
    try {
      const target = Math.min(Math.max(1, Math.round(page)), doc.numPages);
      const blob = await this.pdf.renderPageToBlob(doc, target, COVER_WIDTH_PX);
      await this.db.putCover({ bookId: id, blob, updatedAt: Date.now() });
      this.store.library.bumpCoverVersion(id, { kind: 'page', page: target });
    } finally {
      await this.pdf.close(doc);
    }
  }

  async setCoverFromImage(id: Id, image: Blob): Promise<void> {
    if (!image.type.startsWith('image/')) throw new Error('Please choose an image file');
    const blob = await downscaleImage(image, COVER_WIDTH_PX);
    await this.db.putCover({ bookId: id, blob, updatedAt: Date.now() });
    this.store.library.bumpCoverVersion(id, { kind: 'custom' });
  }

  async useGeneratedCover(id: Id): Promise<void> {
    await this.db.deleteCover(id);
    this.store.library.bumpCoverVersion(id, { kind: 'generated' });
  }
}

async function downscaleImage(image: Blob, maxWidth: number): Promise<Blob> {
  const bitmap = await createImageBitmap(image);
  const scale = Math.min(1, maxWidth / bitmap.width);
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext('2d')?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/webp', 0.88));
  return blob ?? image;
}
