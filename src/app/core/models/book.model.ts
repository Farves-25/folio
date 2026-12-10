import type { Entity, Id, Timestamp } from './common.model';

/** Where a book's cover image comes from. */
export type BookCover =
  | { readonly kind: 'page'; readonly page: number }
  | { readonly kind: 'custom' }
  /** Typographic cover drawn in CSS (locked PDFs, render failures, user reset). */
  | { readonly kind: 'generated' };

/** Facts learned about the PDF file itself at import time (or on first unlock). */
export interface PdfFacts {
  /** True when the PDF needs a password to open. */
  readonly encrypted: boolean;
  /** True when the first pages carry no extractable text (likely a scan). */
  readonly scanned: boolean;
  readonly hasOutline: boolean;
  /** Size of page 1 in PDF points, used for cover aspect ratio and layout. */
  readonly pageWidth: number;
  readonly pageHeight: number;
  readonly producer?: string;
  readonly pdfVersion?: string;
}

export interface ReadingProgress {
  /** Last page the reader showed (1-based). */
  readonly page: number;
  /** Furthest page reached (1-based). */
  readonly maxPage: number;
  /** 0–100, from `page / pageCount`. */
  readonly percent: number;
  readonly finishedAt: Timestamp | null;
}

export interface Book extends Entity {
  /** SHA-256 hex of the PDF bytes; key into the `files` table. Duplicates share one blob. */
  readonly fileId: string;
  readonly fileName: string;
  readonly fileSize: number;

  readonly title: string;
  readonly author: string;
  readonly description: string;
  readonly tags: readonly string[];
  readonly collectionIds: readonly Id[];
  readonly favorite: boolean;

  /** 0 until known (a locked PDF learns its page count when first unlocked). */
  readonly pageCount: number;
  readonly progress: ReadingProgress;
  readonly cover: BookCover;
  /** Bumped whenever the cover blob changes, so cached object URLs are refreshed. */
  readonly coverVersion: number;
  readonly pdf: PdfFacts;

  readonly addedAt: Timestamp;
  readonly lastOpenedAt: Timestamp | null;
  /** Soft delete: set while the undo toast is visible, purged afterwards. */
  readonly deletedAt: Timestamp | null;
}

export interface Collection extends Entity {
  readonly name: string;
  /** Manual ordering in the sidebar. */
  readonly order: number;
}

/** Binary assets live outside the store, written once at import. */
export interface StoredFile {
  readonly id: string; // sha-256 hex
  readonly blob: Blob;
  readonly size: number;
  readonly addedAt: Timestamp;
}

export interface StoredCover {
  readonly bookId: Id;
  readonly blob: Blob;
  readonly updatedAt: Timestamp;
}
