import type { Annotation, AnnotationHistory, AnnotationToolState } from './annotation.model';
import type { Book, Collection } from './book.model';
import type { Id, Timestamp } from './common.model';
import type { Note, NoteDraft } from './note.model';
import type { ReadingMode, Settings, SpreadLayout } from './settings.model';
import type { Flashcard, PomodoroState, ReadingSession, ReviewLog, VocabularyEntry } from './study.model';

/**
 * Each slice is persisted in two parts:
 *  - a small *snapshot* row in the `appState` table (debounced, merged across tabs), and
 *  - zero or more *entity maps*, each mirrored row-by-row into its own table
 *    (only changed rows are written, so large collections stay cheap).
 * The `…Snapshot` types below are exactly what is written to `appState.data`.
 */
export type SliceKey = 'library' | 'reader' | 'annotations' | 'notes' | 'study' | 'ui' | 'settings';

export type EntityMap<T> = Readonly<Record<Id, T>>;

// ─── library ────────────────────────────────────────────────────────────────

export type LibraryShelf =
  | { readonly kind: 'all' }
  | { readonly kind: 'favorites' }
  | { readonly kind: 'recent' }
  | { readonly kind: 'finished' }
  | { readonly kind: 'collection'; readonly id: Id };

export type LibrarySortField = 'recent' | 'title' | 'author' | 'progress' | 'added';
export type ReadingStatusFilter = 'all' | 'unread' | 'reading' | 'finished';

export interface LibraryViewState {
  readonly layout: 'grid' | 'list';
  readonly sort: { readonly field: LibrarySortField; readonly direction: 'asc' | 'desc' };
  readonly shelf: LibraryShelf;
  readonly query: string;
  readonly tags: readonly string[];
  readonly status: ReadingStatusFilter;
}

export interface LibrarySnapshot {
  readonly view: LibraryViewState;
}

export interface LibraryState extends LibrarySnapshot {
  readonly books: EntityMap<Book>; // table: books
  readonly collections: EntityMap<Collection>; // table: collections
}

// ─── reader ─────────────────────────────────────────────────────────────────

export type ZoomMode = 'fit-page' | 'fit-width' | 'custom';
export type ReaderSidebarTab = 'thumbnails' | 'outline' | 'bookmarks' | 'annotations' | 'search';

export interface Bookmark {
  readonly id: Id;
  readonly page: number;
  readonly label: string;
  readonly createdAt: Timestamp;
}

/** Everything needed to put a book back on screen exactly as it was. One row per book. */
export interface BookViewState {
  readonly id: Id; // = bookId
  readonly page: number;
  readonly mode: ReadingMode;
  readonly layout: SpreadLayout;
  readonly zoom: { readonly mode: ZoomMode; readonly scale: number };
  /** Scroll offset normalised to content size (0–1), so it survives a window resize. */
  readonly scroll: { readonly x: number; readonly y: number };
  readonly bookmarks: readonly Bookmark[];
  readonly lastSearch: string;
  readonly updatedAt: Timestamp;
}

export interface ReaderSnapshot {
  readonly lastBookId: Id | null;
}

export interface ReaderState extends ReaderSnapshot {
  readonly books: EntityMap<BookViewState>; // table: readerStates
}

// ─── annotations ────────────────────────────────────────────────────────────

export interface AnnotationsSnapshot {
  readonly tool: AnnotationToolState;
}

export interface AnnotationsState extends AnnotationsSnapshot {
  readonly items: EntityMap<Annotation>; // table: annotations
  readonly history: EntityMap<AnnotationHistory>; // table: history (keyed by bookId)
}

// ─── notes ──────────────────────────────────────────────────────────────────

export interface NotesSnapshot {
  /** Which note is open in each notebook; key = bookId or 'global'. */
  readonly activeNote: Readonly<Record<string, Id>>;
  readonly searchQuery: string;
  /** Note editor view (added in snapshot v2). */
  readonly editorMode: NoteEditorMode;
}

export type NoteEditorMode = 'write' | 'split' | 'preview';

export interface NotesState extends NotesSnapshot {
  readonly notes: EntityMap<Note>; // table: notes
  readonly drafts: EntityMap<NoteDraft & { readonly id: Id }>; // table: drafts (keyed by noteId)
}

// ─── study ──────────────────────────────────────────────────────────────────

export interface StudySnapshot {
  readonly pomodoro: PomodoroState;
  readonly highlightsFilter: {
    readonly colors: readonly string[];
    readonly tags: readonly string[];
    readonly bookIds: readonly Id[];
    readonly query: string;
  };
}

export interface StudyState extends StudySnapshot {
  readonly flashcards: EntityMap<Flashcard>; // table: flashcards
  readonly reviews: EntityMap<ReviewLog>; // table: reviews
  readonly sessions: EntityMap<ReadingSession>; // table: sessions
  readonly vocabulary: EntityMap<VocabularyEntry>; // table: vocabulary
}

// ─── ui ─────────────────────────────────────────────────────────────────────

export interface PanelState {
  readonly open: boolean;
  /** px */
  readonly width: number;
}

export interface UiSnapshot {
  /** Restored on launch when the app is opened at its root URL. */
  readonly lastUrl: string;
  readonly panels: {
    readonly appSidebar: PanelState;
    readonly readerSidebar: PanelState & { readonly tab: ReaderSidebarTab };
    readonly notesPanel: PanelState;
  };
  readonly focusMode: boolean;
  /** Command ids, most recent first. */
  readonly recentCommands: readonly string[];
  readonly firstLaunchAt: Timestamp | null;
}

export type UiState = UiSnapshot;

// ─── settings ───────────────────────────────────────────────────────────────

export type SettingsState = Settings;

// ─── persistence envelope ───────────────────────────────────────────────────

/** A row in the `appState` table. */
export interface PersistedSliceRow {
  readonly key: SliceKey;
  /** Snapshot schema version, used by migrations. */
  readonly version: number;
  /** Monotonic write counter, used to detect concurrent writes from other tabs. */
  readonly rev: number;
  readonly updatedAt: Timestamp;
  /** Tab that last wrote the row. */
  readonly origin: string;
  readonly data: unknown;
}
