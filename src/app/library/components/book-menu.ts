import type { Book, Collection } from '../../core/models';
import type { MenuEntry } from '../../shared/ui/menu.component';

export interface BookMenuActions {
  open(book: Book): void;
  edit(book: Book): void;
  toggleFavorite(book: Book): void;
  toggleCollection(book: Book, collection: Collection, member: boolean): void;
  newCollectionWith(book: Book): void;
  duplicate(book: Book): void;
  resetProgress(book: Book): void;
  remove(book: Book): void;
}

/** Context menu shared by grid cards and list rows. */
export function bookMenu(book: Book, collections: readonly Collection[], a: BookMenuActions): MenuEntry[] {
  return [
    { label: 'Open', icon: 'book-open', run: () => a.open(book) },
    { label: 'Edit details…', icon: 'pencil', run: () => a.edit(book) },
    { label: book.favorite ? 'Remove from favorites' : 'Add to favorites', icon: 'star', run: () => a.toggleFavorite(book) },
    { kind: 'separator' },
    { kind: 'heading', label: 'Collections' },
    ...collections.map<MenuEntry>((c) => {
      const member = book.collectionIds.includes(c.id);
      return { label: c.name, checked: member, run: () => a.toggleCollection(book, c, !member) };
    }),
    { label: 'New collection…', icon: 'folder-plus', run: () => a.newCollectionWith(book) },
    { kind: 'separator' },
    { label: 'Duplicate', icon: 'copy', run: () => a.duplicate(book) },
    ...(book.progress.maxPage > 1 || book.progress.finishedAt
      ? [{ label: 'Mark as unread', icon: 'undo', run: () => a.resetProgress(book) } satisfies MenuEntry]
      : []),
    { label: 'Delete', icon: 'trash', danger: true, run: () => a.remove(book) },
  ];
}
