import { Injectable, computed, signal } from '@angular/core';
import type {
  Book,
  Collection,
  EntityMap,
  Id,
  LibraryShelf,
  LibrarySnapshot,
  LibrarySortField,
  LibraryState,
  LibraryViewState,
  ReadingStatusFilter,
} from '../../models';
import { newId } from '../../util/id';
import { clamp, omitKey } from '../../util/object';
import { Slice, entityBinding } from '../slice';
import {
  continueReading,
  filterAndSort,
  liveBooks,
  readingStatus,
  shelfEquals,
  sortedCollections,
  tagCounts,
} from './library.selectors';

export const DEFAULT_LIBRARY_VIEW: LibraryViewState = {
  layout: 'grid',
  sort: { field: 'recent', direction: 'desc' },
  shelf: { kind: 'all' },
  query: '',
  tags: [],
  status: 'all',
};

export type BookPatch = Partial<
  Pick<Book, 'title' | 'author' | 'description' | 'tags' | 'collectionIds' | 'favorite' | 'cover' | 'pageCount' | 'pdf'>
>;

function normalizeTags(tags: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of tags) {
    const tag = raw.trim().replace(/^#/, '').replace(/\s+/g, ' ').toLowerCase();
    if (tag && !seen.has(tag)) {
      seen.add(tag);
      out.push(tag);
    }
  }
  return out;
}

@Injectable({ providedIn: 'root' })
export class LibraryStore extends Slice<LibraryState, LibrarySnapshot> {
  constructor() {
    super({
      key: 'library',
      version: 1,
      initial: () => ({ books: {}, collections: {}, view: DEFAULT_LIBRARY_VIEW }),
      toSnapshot: (s) => ({ view: s.view }),
      withSnapshot: (s, p) => ({ ...s, view: p.view }),
      entities: [
        entityBinding<LibraryState, 'books'>('books', (s) => s.books, (s, books) => ({ ...s, books })),
        entityBinding<LibraryState, 'collections'>('collections', (s) => s.collections, (s, collections) => ({ ...s, collections })),
      ],
      migrations: {},
    });
  }

  /** Ticks every minute so "recent" shelves and relative dates stay current. */
  private readonly now = signal(Date.now());
  private readonly ticker = setInterval(() => this.now.set(Date.now()), 60_000);

  // ─── selectors ────────────────────────────────────────────────────────────

  readonly view = this.select((s) => s.view);
  readonly booksById = this.select((s) => s.books);
  readonly books = computed(() => liveBooks(this.booksById()));
  readonly visibleBooks = computed(() => filterAndSort(this.books(), this.view(), this.now()));
  readonly continueReading = computed(() => continueReading(this.books()));
  readonly tags = computed(() => tagCounts(this.books()));
  readonly collections = computed(() => sortedCollections(this.state().collections));
  readonly collectionsById = this.select((s) => s.collections);
  readonly hasActiveFilters = computed(() => {
    const v = this.view();
    return v.query.trim() !== '' || v.tags.length > 0 || v.status !== 'all';
  });
  readonly shelfCounts = computed(() => {
    const books = this.books();
    const now = this.now();
    const counts = { all: books.length, favorites: 0, recent: 0, finished: 0, collections: {} as Record<Id, number> };
    for (const b of books) {
      if (b.favorite) counts.favorites++;
      if (b.lastOpenedAt !== null && now - b.lastOpenedAt < 30 * 864e5) counts.recent++;
      if (readingStatus(b) === 'finished') counts.finished++;
      for (const c of b.collectionIds) counts.collections[c] = (counts.collections[c] ?? 0) + 1;
    }
    return counts;
  });

  book(id: Id): Book | undefined {
    const book = this.state().books[id];
    return book && book.deletedAt === null ? book : undefined;
  }

  /** Includes soft-deleted books (for undo and cascade cleanup). */
  anyBook(id: Id): Book | undefined {
    return this.state().books[id];
  }

  booksWithFile(fileId: string): Book[] {
    return this.books().filter((b) => b.fileId === fileId);
  }

  // ─── book actions ─────────────────────────────────────────────────────────

  addBook(book: Book): void {
    this.update('addBook', (s) => ({ ...s, books: { ...s.books, [book.id]: book } }));
  }

  updateBook(id: Id, patch: BookPatch, action = 'updateBook'): void {
    this.patchBook(id, action, (b) => {
      const next: Book = { ...b, ...patch, updatedAt: Date.now() };
      return patch.tags ? { ...next, tags: normalizeTags(patch.tags) } : next;
    });
  }

  toggleFavorite(id: Id): void {
    this.patchBook(id, 'toggleFavorite', (b) => ({ ...b, favorite: !b.favorite, updatedAt: Date.now() }));
  }

  bumpCoverVersion(id: Id, cover: Book['cover']): void {
    this.patchBook(id, 'setCover', (b) => ({ ...b, cover, coverVersion: b.coverVersion + 1, updatedAt: Date.now() }));
  }

  markOpened(id: Id): void {
    this.patchBook(id, 'markOpened', (b) => ({ ...b, lastOpenedAt: Date.now(), updatedAt: Date.now() }));
  }

  /** Called by the reader whenever the visible page changes. */
  setProgress(id: Id, page: number): void {
    this.patchBook(id, 'setProgress', (b) => {
      if (b.pageCount <= 0) return b;
      const p = clamp(Math.round(page), 1, b.pageCount);
      const maxPage = Math.max(b.progress.maxPage, p);
      const percent = Math.round((p / b.pageCount) * 1000) / 10;
      const finishedAt = b.progress.finishedAt ?? (p >= b.pageCount ? Date.now() : null);
      if (p === b.progress.page && maxPage === b.progress.maxPage && finishedAt === b.progress.finishedAt) return b;
      return { ...b, progress: { page: p, maxPage, percent, finishedAt }, updatedAt: Date.now() };
    });
  }

  resetProgress(id: Id): void {
    this.patchBook(id, 'resetProgress', (b) => ({
      ...b,
      progress: { page: 1, maxPage: 1, percent: 0, finishedAt: null },
      updatedAt: Date.now(),
    }));
  }

  softDelete(ids: readonly Id[]): void {
    const at = Date.now();
    this.update('softDelete', (s) => {
      const books: Record<Id, Book> = { ...s.books };
      for (const id of ids) {
        const b = books[id];
        if (b) books[id] = { ...b, deletedAt: at, updatedAt: at };
      }
      return { ...s, books };
    });
  }

  restore(ids: readonly Id[]): void {
    this.update('restore', (s) => {
      const books: Record<Id, Book> = { ...s.books };
      for (const id of ids) {
        const b = books[id];
        if (b) books[id] = { ...b, deletedAt: null, updatedAt: Date.now() };
      }
      return { ...s, books };
    });
  }

  /** Hard delete. Assets and dependent data are cleaned up by LibraryService. */
  purge(ids: readonly Id[]): void {
    this.update('purge', (s) => {
      let books: EntityMap<Book> = s.books;
      for (const id of ids) books = omitKey(books, id);
      return books === s.books ? s : { ...s, books };
    });
  }

  // ─── collections ──────────────────────────────────────────────────────────

  createCollection(name: string): Id {
    const id = newId();
    const now = Date.now();
    const order = Math.max(0, ...Object.values(this.state().collections).map((c) => c.order + 1));
    const collection: Collection = { id, name: name.trim() || 'Untitled collection', order, createdAt: now, updatedAt: now };
    this.update('createCollection', (s) => ({ ...s, collections: { ...s.collections, [id]: collection } }));
    return id;
  }

  renameCollection(id: Id, name: string): void {
    const trimmed = name.trim();
    if (!trimmed) return;
    this.update('renameCollection', (s) => {
      const c = s.collections[id];
      if (!c || c.name === trimmed) return s;
      return { ...s, collections: { ...s.collections, [id]: { ...c, name: trimmed, updatedAt: Date.now() } } };
    });
  }

  moveCollection(id: Id, toIndex: number): void {
    this.update('moveCollection', (s) => {
      const list = sortedCollections(s.collections);
      const from = list.findIndex((c) => c.id === id);
      if (from < 0) return s;
      const [moved] = list.splice(from, 1);
      if (!moved) return s;
      list.splice(clamp(toIndex, 0, list.length), 0, moved);
      const collections: Record<Id, Collection> = {};
      list.forEach((c, order) => (collections[c.id] = c.order === order ? c : { ...c, order, updatedAt: Date.now() }));
      return { ...s, collections };
    });
  }

  deleteCollection(id: Id): void {
    this.update('deleteCollection', (s) => {
      const books: Record<Id, Book> = { ...s.books };
      for (const b of Object.values(s.books)) {
        if (b.collectionIds.includes(id)) {
          books[b.id] = { ...b, collectionIds: b.collectionIds.filter((c) => c !== id), updatedAt: Date.now() };
        }
      }
      const view: LibraryViewState =
        s.view.shelf.kind === 'collection' && s.view.shelf.id === id ? { ...s.view, shelf: { kind: 'all' } } : s.view;
      return { ...s, books, view, collections: omitKey(s.collections, id) };
    });
  }

  setInCollection(bookIds: readonly Id[], collectionId: Id, member: boolean): void {
    this.update(member ? 'addToCollection' : 'removeFromCollection', (s) => {
      const books: Record<Id, Book> = { ...s.books };
      let changed = false;
      for (const id of bookIds) {
        const b = books[id];
        if (!b || b.collectionIds.includes(collectionId) === member) continue;
        changed = true;
        books[id] = {
          ...b,
          collectionIds: member ? [...b.collectionIds, collectionId] : b.collectionIds.filter((c) => c !== collectionId),
          updatedAt: Date.now(),
        };
      }
      return changed ? { ...s, books } : s;
    });
  }

  // ─── view ─────────────────────────────────────────────────────────────────

  setLayout(layout: LibraryViewState['layout']): void {
    this.patchView('setLayout', { layout });
  }

  setSort(field: LibrarySortField, direction?: 'asc' | 'desc'): void {
    const natural: Record<LibrarySortField, 'asc' | 'desc'> = {
      recent: 'desc',
      added: 'desc',
      progress: 'desc',
      title: 'asc',
      author: 'asc',
    };
    this.patchView('setSort', { sort: { field, direction: direction ?? natural[field] } });
  }

  toggleSortDirection(): void {
    const sort = this.view().sort;
    this.patchView('toggleSortDirection', { sort: { ...sort, direction: sort.direction === 'asc' ? 'desc' : 'asc' } });
  }

  setShelf(shelf: LibraryShelf): void {
    if (shelfEquals(shelf, this.view().shelf)) return;
    this.patchView('setShelf', { shelf });
  }

  setQuery(query: string): void {
    this.patchView('setQuery', { query });
  }

  toggleTagFilter(tag: string): void {
    const tags = this.view().tags;
    this.patchView('toggleTagFilter', { tags: tags.includes(tag) ? tags.filter((t) => t !== tag) : [...tags, tag] });
  }

  setStatusFilter(status: ReadingStatusFilter): void {
    this.patchView('setStatusFilter', { status });
  }

  clearFilters(): void {
    this.patchView('clearFilters', { query: '', tags: [], status: 'all' });
  }

  // ─── internals ────────────────────────────────────────────────────────────

  private patchView(action: string, patch: Partial<LibraryViewState>): void {
    this.update(action, (s) => {
      const changed = (Object.keys(patch) as (keyof LibraryViewState)[]).some((k) => patch[k] !== s.view[k]);
      return changed ? { ...s, view: { ...s.view, ...patch } } : s;
    });
  }

  private patchBook(id: Id, action: string, recipe: (b: Book) => Book): void {
    this.update(action, (s) => {
      const b = s.books[id];
      if (!b) return s;
      const next = recipe(b);
      return next === b ? s : { ...s, books: { ...s.books, [id]: next } };
    });
  }

  /** Root services are destroyed with the app (and between tests). */
  ngOnDestroy(): void {
    clearInterval(this.ticker);
  }
}
