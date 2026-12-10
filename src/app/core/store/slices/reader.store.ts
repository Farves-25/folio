import { Injectable } from '@angular/core';
import type { BookViewState, Bookmark, Id, ReaderSnapshot, ReaderState, ReadingMode, SpreadLayout, ZoomMode } from '../../models';
import { newId } from '../../util/id';
import { clamp, omitKey } from '../../util/object';
import { Slice, entityBinding } from '../slice';

export function defaultBookView(id: Id, mode: ReadingMode, layout: SpreadLayout): BookViewState {
  return {
    id,
    page: 1,
    mode,
    layout,
    zoom: { mode: 'fit-page', scale: 1 },
    scroll: { x: 0, y: 0 },
    bookmarks: [],
    lastSearch: '',
    updatedAt: Date.now(),
  };
}

/** Per-book reading position and view, one IndexedDB row per book. */
@Injectable({ providedIn: 'root' })
export class ReaderStore extends Slice<ReaderState, ReaderSnapshot> {
  constructor() {
    super({
      key: 'reader',
      version: 1,
      initial: () => ({ lastBookId: null, books: {} }),
      toSnapshot: (s) => ({ lastBookId: s.lastBookId }),
      withSnapshot: (s, p) => ({ ...s, lastBookId: p.lastBookId }),
      entities: [entityBinding<ReaderState, 'readerStates'>('readerStates', (s) => s.books, (s, books) => ({ ...s, books }))],
      migrations: {},
    });
  }

  readonly lastBookId = this.select((s) => s.lastBookId);

  viewOf(bookId: Id): BookViewState | undefined {
    return this.state().books[bookId];
  }

  open(bookId: Id, defaults: { mode: ReadingMode; layout: SpreadLayout }): BookViewState {
    const existing = this.state().books[bookId];
    const view = existing ?? defaultBookView(bookId, defaults.mode, defaults.layout);
    this.update('open', (s) => ({
      ...s,
      lastBookId: bookId,
      books: existing ? s.books : { ...s.books, [bookId]: view },
    }));
    return view;
  }

  setPage(bookId: Id, page: number): void {
    this.patch(bookId, 'setPage', (v) => (v.page === page ? v : { ...v, page: Math.max(1, Math.round(page)) }));
  }

  setMode(bookId: Id, mode: ReadingMode): void {
    this.patch(bookId, 'setMode', (v) => (v.mode === mode ? v : { ...v, mode }));
  }

  setLayout(bookId: Id, layout: SpreadLayout): void {
    this.patch(bookId, 'setLayout', (v) => (v.layout === layout ? v : { ...v, layout }));
  }

  setZoom(bookId: Id, mode: ZoomMode, scale: number): void {
    const s = clamp(scale, 0.25, 8);
    this.patch(bookId, 'setZoom', (v) => (v.zoom.mode === mode && v.zoom.scale === s ? v : { ...v, zoom: { mode, scale: s } }));
  }

  setScroll(bookId: Id, x: number, y: number): void {
    const sx = clamp(x, 0, 1);
    const sy = clamp(y, 0, 1);
    this.patch(bookId, 'setScroll', (v) => (v.scroll.x === sx && v.scroll.y === sy ? v : { ...v, scroll: { x: sx, y: sy } }));
  }

  setLastSearch(bookId: Id, query: string): void {
    this.patch(bookId, 'setLastSearch', (v) => (v.lastSearch === query ? v : { ...v, lastSearch: query }));
  }

  toggleBookmark(bookId: Id, page: number, label = `Page ${page}`): void {
    this.patch(bookId, 'toggleBookmark', (v) => {
      const has = v.bookmarks.some((b) => b.page === page);
      const bookmarks: Bookmark[] = has
        ? v.bookmarks.filter((b) => b.page !== page)
        : [...v.bookmarks, { id: newId(), page, label, createdAt: Date.now() }].sort((a, b) => a.page - b.page);
      return { ...v, bookmarks };
    });
  }

  renameBookmark(bookId: Id, bookmarkId: Id, label: string): void {
    this.patch(bookId, 'renameBookmark', (v) => ({
      ...v,
      bookmarks: v.bookmarks.map((b) => (b.id === bookmarkId ? { ...b, label } : b)),
    }));
  }

  /** Cascade when a book is purged from the library. */
  removeBooks(bookIds: readonly Id[]): void {
    this.update('removeBooks', (s) => {
      let books = s.books;
      for (const id of bookIds) books = omitKey(books, id);
      const lastBookId = s.lastBookId && bookIds.includes(s.lastBookId) ? null : s.lastBookId;
      return books === s.books && lastBookId === s.lastBookId ? s : { ...s, books, lastBookId };
    });
  }

  private patch(bookId: Id, action: string, recipe: (v: BookViewState) => BookViewState): void {
    this.update(action, (s) => {
      const v = s.books[bookId];
      if (!v) return s;
      const next = recipe(v);
      return next === v ? s : { ...s, books: { ...s.books, [bookId]: { ...next, updatedAt: Date.now() } } };
    });
  }
}
