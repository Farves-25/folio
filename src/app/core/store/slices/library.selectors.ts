import type { Book, Collection, EntityMap, LibraryShelf, LibraryViewState, ReadingStatusFilter } from '../../models';

const RECENT_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;

export function readingStatus(book: Book): Exclude<ReadingStatusFilter, 'all'> {
  if (book.progress.finishedAt !== null || book.progress.percent >= 100) return 'finished';
  if (book.lastOpenedAt === null && book.progress.maxPage <= 1) return 'unread';
  return 'reading';
}

export function liveBooks(books: EntityMap<Book>): Book[] {
  return Object.values(books).filter((b) => b.deletedAt === null);
}

export function onShelf(book: Book, shelf: LibraryShelf, now: number): boolean {
  switch (shelf.kind) {
    case 'all':
      return true;
    case 'favorites':
      return book.favorite;
    case 'recent':
      return book.lastOpenedAt !== null && now - book.lastOpenedAt < RECENT_WINDOW_MS;
    case 'finished':
      return readingStatus(book) === 'finished';
    case 'collection':
      return book.collectionIds.includes(shelf.id);
  }
}

/** Case- and accent-insensitive match over title, author, tags and file name. */
export function matchesQuery(book: Book, query: string): boolean {
  const q = normalize(query.trim());
  if (!q) return true;
  const haystack = normalize([book.title, book.author, book.fileName, book.description, ...book.tags].join(' \u0001 '));
  return q.split(/\s+/).every((term) => {
    if (term.startsWith('#')) return book.tags.some((t) => normalize(t) === term.slice(1));
    return haystack.includes(term);
  });
}

function normalize(value: string): string {
  return value.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase();
}

const collator = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true });

export function compareBooks(field: LibraryViewState['sort']['field']): (a: Book, b: Book) => number {
  switch (field) {
    case 'title':
      return (a, b) => collator.compare(a.title, b.title);
    case 'author':
      return (a, b) => collator.compare(a.author || '￿', b.author || '￿') || collator.compare(a.title, b.title);
    case 'progress':
      return (a, b) => a.progress.percent - b.progress.percent || collator.compare(a.title, b.title);
    case 'added':
      return (a, b) => a.addedAt - b.addedAt;
    case 'recent':
      // Never-opened books sort by when they were added, after opened ones.
      return (a, b) => (a.lastOpenedAt ?? a.addedAt / 1e3) - (b.lastOpenedAt ?? b.addedAt / 1e3);
  }
}

export function filterAndSort(books: readonly Book[], view: LibraryViewState, now = Date.now()): Book[] {
  const cmp = compareBooks(view.sort.field);
  const dir = view.sort.direction === 'asc' ? 1 : -1;
  return books
    .filter(
      (b) =>
        onShelf(b, view.shelf, now) &&
        matchesQuery(b, view.query) &&
        (view.status === 'all' || readingStatus(b) === view.status) &&
        view.tags.every((t) => b.tags.includes(t)),
    )
    .sort((a, b) => cmp(a, b) * dir);
}

export function continueReading(books: readonly Book[], limit = 8): Book[] {
  return books
    .filter((b) => b.lastOpenedAt !== null && readingStatus(b) === 'reading')
    .sort((a, b) => (b.lastOpenedAt ?? 0) - (a.lastOpenedAt ?? 0))
    .slice(0, limit);
}

export function tagCounts(books: readonly Book[]): { tag: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const b of books) for (const t of b.tags) counts.set(t, (counts.get(t) ?? 0) + 1);
  return [...counts.entries()]
    .map(([tag, count]) => ({ tag, count }))
    .sort((a, b) => b.count - a.count || collator.compare(a.tag, b.tag));
}

export function sortedCollections(collections: EntityMap<Collection>): Collection[] {
  return Object.values(collections).sort((a, b) => a.order - b.order || collator.compare(a.name, b.name));
}

export function shelfEquals(a: LibraryShelf, b: LibraryShelf): boolean {
  return a.kind === b.kind && (a.kind !== 'collection' || (b.kind === 'collection' && a.id === b.id));
}

/** URL form of a shelf: `all`, `favorites`, …, or a collection id. */
export function shelfToParam(shelf: LibraryShelf): string {
  return shelf.kind === 'collection' ? `c:${shelf.id}` : shelf.kind;
}

export function shelfFromParam(param: string | null | undefined): LibraryShelf | null {
  if (!param) return null;
  if (param.startsWith('c:') && param.length > 2) return { kind: 'collection', id: param.slice(2) };
  if (param === 'all' || param === 'favorites' || param === 'recent' || param === 'finished') return { kind: param };
  return null;
}
