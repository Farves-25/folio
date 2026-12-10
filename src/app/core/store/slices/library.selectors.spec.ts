import type { Book, LibraryViewState } from '../../models';
import { continueReading, filterAndSort, matchesQuery, readingStatus, shelfFromParam, shelfToParam, tagCounts } from './library.selectors';
import { DEFAULT_LIBRARY_VIEW } from './library.store';

const NOW = Date.UTC(2026, 11, 1);
let n = 0;
function book(patch: Partial<Book> = {}): Book {
  n++;
  return {
    id: `b${n}`,
    fileId: `f${n}`,
    fileName: `file-${n}.pdf`,
    fileSize: 1000,
    title: `Book ${n}`,
    author: '',
    description: '',
    tags: [],
    collectionIds: [],
    favorite: false,
    pageCount: 100,
    progress: { page: 1, maxPage: 1, percent: 0, finishedAt: null },
    cover: { kind: 'page', page: 1 },
    coverVersion: 1,
    pdf: { encrypted: false, scanned: false, hasOutline: false, pageWidth: 612, pageHeight: 792 },
    createdAt: NOW,
    updatedAt: NOW,
    addedAt: NOW - n * 1000,
    lastOpenedAt: null,
    deletedAt: null,
    ...patch,
  };
}

const view = (patch: Partial<LibraryViewState>): LibraryViewState => ({ ...DEFAULT_LIBRARY_VIEW, ...patch });

describe('library selectors', () => {
  it('derives reading status', () => {
    expect(readingStatus(book())).toBe('unread');
    expect(readingStatus(book({ lastOpenedAt: NOW, progress: { page: 5, maxPage: 5, percent: 5, finishedAt: null } }))).toBe('reading');
    expect(readingStatus(book({ progress: { page: 100, maxPage: 100, percent: 100, finishedAt: NOW } }))).toBe('finished');
  });

  it('matches title, author, tags and #tag terms, ignoring case and accents', () => {
    const b = book({ title: 'Les Misérables', author: 'Victor Hugo', tags: ['classics', 'french'] });
    expect(matchesQuery(b, 'miserables')).toBe(true);
    expect(matchesQuery(b, 'hugo les')).toBe(true);
    expect(matchesQuery(b, '#french')).toBe(true);
    expect(matchesQuery(b, '#fren')).toBe(false);
    expect(matchesQuery(b, 'tolstoy')).toBe(false);
  });

  it('filters by shelf, tags and status, then sorts', () => {
    const a = book({ title: 'Beta', favorite: true, tags: ['x'] });
    const b = book({ title: 'alpha', favorite: true });
    const c = book({ title: 'Gamma', collectionIds: ['col'] });
    const all = [a, b, c];
    expect(filterAndSort(all, view({ shelf: { kind: 'favorites' }, sort: { field: 'title', direction: 'asc' } }), NOW).map((x) => x.title)).toEqual([
      'alpha',
      'Beta',
    ]);
    expect(filterAndSort(all, view({ shelf: { kind: 'collection', id: 'col' } }), NOW)).toEqual([c]);
    expect(filterAndSort(all, view({ tags: ['x'] }), NOW)).toEqual([a]);
  });

  it('sorts recently opened first, unopened books after', () => {
    const old = book({ lastOpenedAt: NOW - 5000 });
    const fresh = book({ lastOpenedAt: NOW - 10 });
    const never = book();
    expect(filterAndSort([never, old, fresh], view({}), NOW).map((b) => b.id)).toEqual([fresh.id, old.id, never.id]);
  });

  it('builds the continue-reading row from books in progress', () => {
    const reading = book({ lastOpenedAt: NOW, progress: { page: 10, maxPage: 10, percent: 10, finishedAt: null } });
    const done = book({ lastOpenedAt: NOW, progress: { page: 100, maxPage: 100, percent: 100, finishedAt: NOW } });
    expect(continueReading([reading, done, book()])).toEqual([reading]);
  });

  it('counts tags', () => {
    expect(tagCounts([book({ tags: ['a', 'b'] }), book({ tags: ['a'] })])).toEqual([
      { tag: 'a', count: 2 },
      { tag: 'b', count: 1 },
    ]);
  });

  it('round-trips shelves through the URL', () => {
    expect(shelfFromParam(shelfToParam({ kind: 'collection', id: 'abc' }))).toEqual({ kind: 'collection', id: 'abc' });
    expect(shelfFromParam('favorites')).toEqual({ kind: 'favorites' });
    expect(shelfFromParam('nonsense')).toBeNull();
  });
});
