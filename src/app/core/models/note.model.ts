import type { Entity, Id, Timestamp } from './common.model';

/**
 * A note is Markdown source (GFM + task lists + KaTeX `$…$`/`$$…$$`).
 * Quotes dragged from highlights are stored as
 * `> [!quote](folio://book/<bookId>/page/<n>#<annotationId>)` blocks so they stay linked.
 * Images are stored as `folio-asset://<assetId>` references to the `noteAssets` table.
 */
export interface Note extends Entity {
  /** null = global notebook; otherwise the book's notebook. */
  readonly bookId: Id | null;
  readonly title: string;
  readonly content: string;
  readonly tags: readonly string[];
  readonly pinned: boolean;
  /** Manual order inside its notebook. */
  readonly order: number;
}

/** Editor state that must survive a closed tab, even before the note is "saved". */
export interface NoteDraft {
  readonly noteId: Id;
  readonly content: string;
  readonly selectionStart: number;
  readonly selectionEnd: number;
  readonly scrollTop: number;
  readonly updatedAt: Timestamp;
}

export interface NoteAsset {
  readonly id: Id;
  readonly noteId: Id;
  readonly blob: Blob;
  readonly mime: string;
  readonly createdAt: Timestamp;
}
