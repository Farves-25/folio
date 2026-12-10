import { Injectable, InjectionToken, inject, signal } from '@angular/core';
import type { Id, StoredCover, StoredFile } from '../models';
import { DB_NAME, FolioDb } from './db';

/** Overridable in tests so each spec gets an isolated database. */
export const FOLIO_DB_NAME = new InjectionToken<string>('FOLIO_DB_NAME', {
  providedIn: 'root',
  factory: () => DB_NAME,
});

/**
 * Owns the Dexie instance and the binary-asset tables (PDF files, covers).
 * Structured state goes through the store + PersistenceService instead.
 */
@Injectable({ providedIn: 'root' })
export class DbService {
  readonly db = new FolioDb(inject(FOLIO_DB_NAME));

  /** Set when another tab upgraded the database schema; this tab must reload. */
  readonly outdated = signal(false);

  constructor() {
    this.db.on('versionchange', () => {
      this.outdated.set(true);
      this.db.close();
      return false;
    });
  }

  // ── PDF files (content-addressed by SHA-256, shared by duplicated books) ──

  async putFile(file: StoredFile): Promise<void> {
    await this.db.files.put(file);
  }

  async hasFile(id: string): Promise<boolean> {
    return (await this.db.files.where('id').equals(id).count()) > 0;
  }

  async getFile(id: string): Promise<StoredFile | undefined> {
    return this.db.files.get(id);
  }

  /** Delete the blob unless another (non-deleted) book still points at it. */
  async deleteFileIfUnused(fileId: string, exceptBookIds: readonly Id[] = []): Promise<boolean> {
    return this.db.transaction('rw', this.db.files, this.db.books, async () => {
      const users = await this.db.books.where('fileId').equals(fileId).toArray();
      const stillUsed = users.some((b) => !exceptBookIds.includes(b.id));
      if (stillUsed) return false;
      await this.db.files.delete(fileId);
      return true;
    });
  }

  // ── covers ──

  async putCover(cover: StoredCover): Promise<void> {
    await this.db.covers.put(cover);
  }

  async getCover(bookId: Id): Promise<StoredCover | undefined> {
    return this.db.covers.get(bookId);
  }

  async deleteCover(bookId: Id): Promise<void> {
    await this.db.covers.delete(bookId);
  }

  /** Total bytes of stored PDFs and covers, as the app itself accounts for it. */
  async assetBytes(): Promise<{ files: number; covers: number }> {
    let files = 0;
    let covers = 0;
    await this.db.files.each((f) => (files += f.size));
    await this.db.covers.each((c) => (covers += c.blob.size));
    return { files, covers };
  }

  /** Remove files no book references any more (e.g. after a crash mid-import). */
  async purgeOrphanFiles(): Promise<number> {
    return this.db.transaction('rw', this.db.files, this.db.books, this.db.covers, async () => {
      const used = new Set((await this.db.books.toArray()).map((b) => b.fileId));
      const bookIds = new Set(await this.db.books.toCollection().primaryKeys());
      const orphanFiles = (await this.db.files.toCollection().primaryKeys()).filter((id) => !used.has(id));
      const orphanCovers = (await this.db.covers.toCollection().primaryKeys()).filter((id) => !bookIds.has(id));
      await this.db.files.bulkDelete(orphanFiles);
      await this.db.covers.bulkDelete(orphanCovers);
      return orphanFiles.length;
    });
  }

  /** Irreversible: wipes every table. */
  async deleteEverything(): Promise<void> {
    this.db.close();
    await this.db.delete();
  }
}
