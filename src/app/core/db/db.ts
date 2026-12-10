import Dexie, { type Table } from 'dexie';
import type {
  Annotation,
  AnnotationHistory,
  Book,
  BookViewState,
  Collection,
  DictionaryCacheEntry,
  Flashcard,
  Id,
  Note,
  NoteAsset,
  NoteDraft,
  PersistedSliceRow,
  ReadingSession,
  ReviewLog,
  StoredCover,
  StoredFile,
  VocabularyEntry,
} from '../models';

export const DB_NAME = 'folio';

/**
 * Tables mirrored row-by-row from store entity maps.
 * Adding a table here requires a new `db.version(n)` below.
 */
export interface EntityTables {
  books: Book;
  collections: Collection;
  readerStates: BookViewState;
  annotations: Annotation;
  history: AnnotationHistory;
  notes: Note;
  drafts: NoteDraft & { readonly id: Id };
  flashcards: Flashcard;
  reviews: ReviewLog;
  sessions: ReadingSession;
  vocabulary: VocabularyEntry;
}

export type EntityTableName = keyof EntityTables;

/**
 * IndexedDB schema.
 *
 * Migration rules (never break these — they protect user data):
 *  1. Never edit an existing `version(n)` block once released. Add `version(n + 1)`.
 *  2. Only list tables/indexes that change in the new version; Dexie carries the rest forward.
 *  3. Transform existing rows in `.upgrade(tx => …)`; it runs once, inside the upgrade transaction.
 *  4. Slice *snapshot* shapes are versioned separately (see persistence/migrations.ts).
 */
// `declare` (not `!:`) so ES2022 class fields do not overwrite the tables Dexie assigns.
export class FolioDb extends Dexie {
  declare books: Table<Book, Id>;
  declare collections: Table<Collection, Id>;
  declare readerStates: Table<BookViewState, Id>;
  declare annotations: Table<Annotation, Id>;
  declare history: Table<AnnotationHistory, Id>;
  declare notes: Table<Note, Id>;
  declare drafts: Table<NoteDraft & { readonly id: Id }, Id>;
  declare flashcards: Table<Flashcard, Id>;
  declare reviews: Table<ReviewLog, Id>;
  declare sessions: Table<ReadingSession, Id>;
  declare vocabulary: Table<VocabularyEntry, Id>;

  declare files: Table<StoredFile, string>;
  declare covers: Table<StoredCover, Id>;
  declare noteAssets: Table<NoteAsset, Id>;
  declare dictionary: Table<DictionaryCacheEntry, string>;
  declare appState: Table<PersistedSliceRow, string>;

  constructor(name = DB_NAME) {
    super(name);

    this.version(1).stores({
      books: 'id, fileId, addedAt, lastOpenedAt, deletedAt',
      collections: 'id, order',
      readerStates: 'id',
      annotations: 'id, bookId, [bookId+page], type, updatedAt',
      history: 'id',
      notes: 'id, bookId, updatedAt',
      drafts: 'id',
      flashcards: 'id, bookId, srs.due',
      reviews: 'id, cardId, at',
      sessions: 'id, bookId, day',
      vocabulary: 'id, word, bookId',
      files: 'id',
      covers: 'bookId',
      noteAssets: 'id, noteId',
      dictionary: 'word',
      appState: 'key',
    });
  }

  entityTable<K extends EntityTableName>(name: K): Table<EntityTables[K], Id> {
    return this.table(name) as Table<EntityTables[K], Id>;
  }
}
