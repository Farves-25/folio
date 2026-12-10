import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  computed,
  effect,
  inject,
  input,
  untracked,
  viewChild,
} from '@angular/core';
import { Router } from '@angular/router';
import { CommandService } from '../core/commands/command.service';
import type { Book, Collection, LibrarySortField, ReadingStatusFilter } from '../core/models';
import { AppStore } from '../core/store/app-store';
import { shelfFromParam, shelfToParam } from '../core/store/slices/library.selectors';
import { LayoutService } from '../layout/layout.service';
import { DialogService } from '../shared/services/dialog.service';
import { IconComponent } from '../shared/ui/icon.component';
import { type MenuEntry, MenuComponent } from '../shared/ui/menu.component';
import { BookCardComponent } from './components/book-card.component';
import type { BookMenuActions } from './components/book-menu';
import { BookRowComponent } from './components/book-row.component';
import { ContinueReadingComponent } from './components/continue-reading.component';
import { BookEditorService } from './services/book-editor.service';
import { ImportService } from './services/import.service';
import { LibraryService } from './services/library.service';

const SORT_LABELS: Record<LibrarySortField, string> = {
  recent: 'Recently opened',
  added: 'Date added',
  title: 'Title',
  author: 'Author',
  progress: 'Progress',
};

const STATUS_FILTERS: readonly { value: ReadingStatusFilter; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'unread', label: 'Unread' },
  { value: 'reading', label: 'Reading' },
  { value: 'finished', label: 'Finished' },
];

@Component({
  selector: 'fo-library-page',
  imports: [IconComponent, MenuComponent, BookCardComponent, BookRowComponent, ContinueReadingComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block' },
  template: `
    <div class="mx-auto flex w-full max-w-[96rem] flex-col gap-8 px-5 pt-6 pb-24 sm:px-8 lg:px-12 lg:pt-10">
      <!-- Header -->
      <header class="flex flex-col gap-5">
        <div class="flex items-end gap-3">
          <button type="button" class="icon-btn -ml-2 lg:hidden" aria-label="Open navigation" (click)="layout.mobileNavOpen.set(true)">
            <fo-icon name="menu" />
          </button>
          <div class="min-w-0 flex-1">
            <p class="eyebrow mb-1">Library</p>
            <h1 class="truncate font-serif text-3xl leading-tight font-medium tracking-tight text-ink sm:text-4xl">{{ shelfTitle() }}</h1>
          </div>
          <button type="button" class="btn-primary shrink-0" (click)="imports.pick()">
            <fo-icon name="upload" [size]="16" />
            <span class="hidden sm:inline">Add PDFs</span>
          </button>
        </div>

        @if (lib.books().length) {
          <div class="flex flex-wrap items-center gap-2">
            <div class="relative min-w-[12rem] flex-1 sm:max-w-sm">
              <fo-icon name="search" [size]="16" class="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-ink-faint" />
              <label for="library-search" class="sr-only">Search books by title, author or tag</label>
              <input
                #search
                id="library-search"
                type="search"
                class="field pr-8 pl-9"
                placeholder="Search title, author, #tag"
                [value]="view().query"
                (input)="lib.setQuery(search.value)"
                (keydown.escape)="lib.setQuery(''); search.blur()"
                autocomplete="off"
              />
              @if (!view().query) {
                <kbd class="kbd pointer-events-none absolute top-1/2 right-2.5 -translate-y-1/2" aria-hidden="true">/</kbd>
              }
            </div>

            <div role="group" aria-label="Reading status" class="flex rounded-lg border border-line bg-surface-sunken p-0.5">
              @for (f of statusFilters; track f.value) {
                <button
                  type="button"
                  class="h-8 rounded-md px-3 text-xs font-medium text-ink-muted transition-colors hover:text-ink aria-pressed:bg-surface-raised aria-pressed:text-ink aria-pressed:shadow-sm"
                  [attr.aria-pressed]="view().status === f.value"
                  (click)="lib.setStatusFilter(f.value)"
                >
                  {{ f.label }}
                </button>
              }
            </div>

            <div class="ml-auto flex items-center gap-1">
              <fo-menu
                label="Sort books"
                icon="arrow-up-down"
                [iconSize]="16"
                [text]="sortLabel()"
                triggerClass="btn-ghost h-9 px-3"
                [entries]="sortMenu"
              />
              <button
                type="button"
                class="icon-btn"
                [attr.aria-label]="view().sort.direction === 'asc' ? 'Ascending, switch to descending' : 'Descending, switch to ascending'"
                (click)="lib.toggleSortDirection()"
              >
                <fo-icon [name]="view().sort.direction === 'asc' ? 'arrow-up' : 'arrow-down'" [size]="16" />
              </button>
              <div role="group" aria-label="Layout" class="ml-1 flex rounded-lg border border-line p-0.5">
                <button type="button" class="icon-btn h-8 w-8" aria-label="Grid view" [attr.aria-pressed]="view().layout === 'grid'" (click)="lib.setLayout('grid')">
                  <fo-icon name="grid" [size]="16" />
                </button>
                <button type="button" class="icon-btn h-8 w-8" aria-label="List view" [attr.aria-pressed]="view().layout === 'list'" (click)="lib.setLayout('list')">
                  <fo-icon name="list" [size]="16" />
                </button>
              </div>
            </div>
          </div>

          @if (view().tags.length) {
            <div class="flex flex-wrap items-center gap-1.5" aria-label="Active tag filters">
              @for (tag of view().tags; track tag) {
                <button type="button" class="chip" aria-pressed="true" (click)="lib.toggleTagFilter(tag)" [attr.aria-label]="'Remove tag filter ' + tag">
                  #{{ tag }} <fo-icon name="x" [size]="12" />
                </button>
              }
            </div>
          }
        }
      </header>

      @if (!lib.books().length) {
        <!-- First-run empty state -->
        <section class="rise-in mx-auto flex max-w-lg flex-col items-center py-16 text-center">
          <svg viewBox="0 0 160 110" class="mb-8 w-44 text-ink-faint" fill="none" stroke="currentColor" stroke-width="1.4" aria-hidden="true">
            <path d="M80 26c-14-9-36-12-58-8v72c22-4 44-1 58 8 14-9 36-12 58-8V18c-22-4-44-1-58 8Z" class="fill-surface-raised" />
            <path d="M80 26v72" />
            <path d="M34 36c11-1.5 23 0 34 4M34 48c11-1.5 23 0 34 4M34 60c11-1.5 23 0 34 4M92 40c11-4 23-5.5 34-4M92 52c11-4 23-5.5 34-4M92 64c11-4 23-5.5 34-4" stroke-linecap="round" opacity=".55" />
          </svg>
          <h2 class="font-serif text-2xl text-ink">Your shelf is waiting</h2>
          <p class="mt-2 text-sm leading-relaxed text-ink-muted">
            Drop PDFs anywhere on this page, paste them, or choose files. Everything stays on this device. Nothing is uploaded.
          </p>
          <button type="button" class="btn-primary mt-6" (click)="imports.pick()"><fo-icon name="upload" [size]="16" /> Choose PDFs</button>
        </section>
      } @else {
        @if (showContinue()) {
          <fo-continue-reading [books]="lib.continueReading()" />
        }

        <section [attr.aria-label]="shelfTitle()" class="flex flex-col gap-4">
          <p class="text-xs text-ink-faint" aria-live="polite">
            {{ countLabel() }}
            @if (lib.hasActiveFilters()) {
              <button type="button" class="ml-2 font-medium text-accent hover:underline" (click)="lib.clearFilters()">Clear filters</button>
            }
          </p>

          @if (!books().length) {
            <div class="flex flex-col items-center rounded-2xl border border-dashed border-line-strong py-16 text-center">
              <fo-icon name="search" [size]="28" class="mb-3 text-ink-faint" />
              <p class="font-serif text-lg text-ink">{{ emptyTitle() }}</p>
              <p class="mt-1 text-sm text-ink-muted">{{ emptyHint() }}</p>
              @if (lib.hasActiveFilters()) {
                <button type="button" class="btn-secondary mt-5" (click)="lib.clearFilters()">Clear filters</button>
              }
            </div>
          } @else if (view().layout === 'grid') {
            <div
              role="list"
              class="grid grid-cols-[repeat(auto-fill,minmax(8.5rem,1fr))] gap-y-10 [--cover-h:12rem] [--cover-w:8.5rem] sm:grid-cols-[repeat(auto-fill,minmax(10rem,1fr))] sm:[--cover-h:14.5rem] sm:[--cover-w:10rem]"
            >
              @for (book of books(); track book.id) {
                <fo-book-card
                  [book]="book"
                  [collections]="lib.collections()"
                  [annotationCount]="annotationCounts()[book.id] ?? 0"
                  [actions]="actions"
                  (favorite)="lib.toggleFavorite($event.id)"
                />
              }
            </div>
          } @else {
            <div class="hidden items-center gap-4 border-b border-line px-3 pb-2 text-[11px] font-semibold tracking-wider text-ink-faint uppercase md:flex" aria-hidden="true">
              <span class="flex-1 pl-14">Title</span>
              <span class="w-36">Progress</span>
              <span class="hidden w-16 text-right lg:block">Notes</span>
              <span class="hidden w-28 lg:block">Opened</span>
              <span class="hidden w-28 xl:block">Added</span>
              <span class="hidden w-20 text-right xl:block">Size</span>
              <span class="w-[4.5rem]"></span>
            </div>
            <div role="list" class="-mx-3 flex flex-col">
              @for (book of books(); track book.id) {
                <fo-book-row
                  [book]="book"
                  [collections]="lib.collections()"
                  [annotationCount]="annotationCounts()[book.id] ?? 0"
                  [actions]="actions"
                  (favorite)="lib.toggleFavorite($event.id)"
                />
              }
            </div>
          }
        </section>
      }
    </div>
  `,
})
export class LibraryPage {
  private readonly store = inject(AppStore);
  protected readonly lib = this.store.library;
  protected readonly imports = inject(ImportService);
  protected readonly layout = inject(LayoutService);
  private readonly library = inject(LibraryService);
  private readonly editor = inject(BookEditorService);
  private readonly dialogs = inject(DialogService);
  private readonly router = inject(Router);
  private readonly commands = inject(CommandService);
  private readonly searchInput = viewChild<ElementRef<HTMLInputElement>>('search');

  /** `?shelf=` query parameter (bound by the router). */
  readonly shelf = input<string>();

  protected readonly statusFilters = STATUS_FILTERS;
  protected readonly view = this.lib.view;
  protected readonly books = this.lib.visibleBooks;
  protected readonly annotationCounts = this.store.annotations.countByBook;

  protected readonly shelfTitle = computed(() => {
    const shelf = this.view().shelf;
    switch (shelf.kind) {
      case 'all':
        return 'All books';
      case 'favorites':
        return 'Favorites';
      case 'recent':
        return 'Recently opened';
      case 'finished':
        return 'Finished';
      case 'collection':
        return this.lib.collectionsById()[shelf.id]?.name ?? 'Collection';
    }
  });

  protected readonly showContinue = computed(
    () => this.view().shelf.kind === 'all' && !this.lib.hasActiveFilters() && this.lib.continueReading().length > 0,
  );
  protected readonly sortLabel = computed(() => SORT_LABELS[this.view().sort.field]);
  protected readonly countLabel = computed(() => {
    const n = this.books().length;
    return `${n} ${n === 1 ? 'book' : 'books'}`;
  });
  protected readonly emptyTitle = computed(() => (this.lib.hasActiveFilters() ? 'No books match' : 'Nothing here yet'));
  protected readonly emptyHint = computed(() => {
    if (this.lib.hasActiveFilters()) return 'Try a different search or clear the filters.';
    switch (this.view().shelf.kind) {
      case 'favorites':
        return 'Star a book to keep it here.';
      case 'recent':
        return 'Books you open in the last 30 days appear here.';
      case 'finished':
        return 'Books you read to the last page appear here.';
      case 'collection':
        return 'Drag books onto this collection in the sidebar, or use a book’s menu.';
      default:
        return '';
    }
  });

  protected readonly sortMenu = (): MenuEntry[] =>
    (Object.keys(SORT_LABELS) as LibrarySortField[]).map((field) => ({
      label: SORT_LABELS[field],
      checked: this.view().sort.field === field,
      run: () => this.lib.setSort(field),
    }));

  protected readonly actions: BookMenuActions = {
    open: (b) => this.library.open(b.id),
    edit: (b) => this.editor.open(b.id),
    toggleFavorite: (b) => this.lib.toggleFavorite(b.id),
    toggleCollection: (b: Book, c: Collection, member: boolean) => this.lib.setInCollection([b.id], c.id, member),
    newCollectionWith: (b) => void this.newCollection([b.id]),
    duplicate: (b) => void this.library.duplicate(b.id),
    resetProgress: (b) => this.lib.resetProgress(b.id),
    remove: (b) => this.library.delete([b.id]),
  };

  constructor() {
    // URL → store: back/forward and shared links pick the shelf.
    // Store → URL: a bare /library is rewritten to the remembered shelf.
    effect(() => {
      const param = this.shelf();
      untracked(() => {
        const fromUrl = shelfFromParam(param);
        const validCollection = fromUrl?.kind !== 'collection' || !!this.lib.collectionsById()[fromUrl.id];
        if (fromUrl && validCollection) {
          this.lib.setShelf(fromUrl);
        } else {
          void this.router.navigate([], { queryParams: { shelf: shelfToParam(this.view().shelf) }, replaceUrl: true });
        }
      });
    });

    this.commands.register(
      [
        {
          id: 'library.search',
          title: 'Search library',
          group: 'Library',
          keys: ['/'],
          icon: 'search',
          run: () => this.searchInput()?.nativeElement.focus(),
        },
        {
          id: 'library.toggle-layout',
          title: 'Toggle grid / list view',
          group: 'View',
          keys: ['v'],
          icon: 'grid',
          run: () => this.lib.setLayout(this.view().layout === 'grid' ? 'list' : 'grid'),
        },
        {
          id: 'library.clear-filters',
          title: 'Clear filters',
          group: 'Library',
          icon: 'filter',
          when: () => this.lib.hasActiveFilters(),
          run: () => this.lib.clearFilters(),
        },
        ...(Object.keys(SORT_LABELS) as LibrarySortField[]).map((field) => ({
          id: `library.sort.${field}`,
          title: `Sort by ${SORT_LABELS[field].toLowerCase()}`,
          group: 'Library' as const,
          icon: 'arrow-up-down' as const,
          run: () => this.lib.setSort(field),
        })),
      ],
      inject(DestroyRef),
    );
  }

  private async newCollection(bookIds: readonly string[]): Promise<void> {
    const name = await this.dialogs.prompt({ title: 'New collection', label: 'Name', placeholder: 'e.g. Philosophy', confirmLabel: 'Create' });
    if (!name) return;
    const id = this.lib.createCollection(name);
    this.lib.setInCollection(bookIds, id, true);
  }
}
