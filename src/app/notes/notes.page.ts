import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import type { Id } from '../core/models';
import { AppStore } from '../core/store/app-store';
import { LayoutService } from '../layout/layout.service';
import { IconComponent } from '../shared/ui/icon.component';
import { NoteEditorComponent } from './components/note-editor.component';
import { NoteHeaderComponent } from './components/note-header.component';
import { NoteListComponent } from './components/note-list.component';
import { GLOBAL, type NotebookKey, NotesService, notebookOf } from './notes.service';

const ALL = 'all';

/**
 * Every notebook in one place: global notes and one notebook per book,
 * with search across the whole library. `?nb=` names the notebook.
 */
@Component({
  selector: 'fo-notes-page',
  imports: [RouterLink, IconComponent, NoteEditorComponent, NoteHeaderComponent, NoteListComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex h-full min-h-0 flex-col' },
  template: `
    <header class="flex shrink-0 items-end gap-3 px-5 pt-6 pb-4 sm:px-8 lg:pt-8">
      <button type="button" class="icon-btn -ml-2 lg:hidden" aria-label="Open navigation" (click)="layout.mobileNavOpen.set(true)">
        <fo-icon name="menu" />
      </button>
      <div class="min-w-0 flex-1">
        <p class="eyebrow mb-1">Study</p>
        <h1 class="font-serif text-3xl leading-tight font-medium tracking-tight text-ink sm:text-4xl">Notes</h1>
      </div>
      <button type="button" class="btn-primary shrink-0" (click)="create()">
        <fo-icon name="plus" [size]="16" /> <span class="hidden sm:inline">New note</span>
      </button>
    </header>

    <div class="notes-grid min-h-0 flex-1 border-t border-line" [class.has-note]="!!activeId()">
      <nav class="notebooks overflow-y-auto border-r border-line p-3" aria-label="Notebooks">
        <ul class="flex flex-col gap-0.5" role="list">
          @for (nb of notebooks(); track nb.key) {
            <li>
              <a class="nav-row" [routerLink]="[]" [queryParams]="{ nb: nb.key }" [attr.aria-current]="nb.key === notebook() ? 'page' : null">
                <fo-icon [name]="nb.icon" [size]="16" />
                <span class="flex-1 truncate">{{ nb.label }}</span>
                <span class="text-xs text-ink-faint tabular-nums">{{ nb.count }}</span>
              </a>
            </li>
          }
        </ul>
      </nav>

      <section class="list flex min-h-0 flex-col border-r border-line" aria-label="Notes">
        <div class="shrink-0 p-3">
          <div class="relative">
            <fo-icon name="search" [size]="15" class="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-ink-faint" />
            <label class="sr-only" for="notes-search">Search notes</label>
            <input
              id="notes-search"
              class="field pl-9"
              [placeholder]="notebook() === 'all' ? 'Search all notes' : 'Search this notebook'"
              [value]="store.notes.searchQuery()"
              (input)="store.notes.setSearch(valueOf($event))"
            />
          </div>
        </div>
        <div class="min-h-0 flex-1 overflow-y-auto">
          <fo-note-list [hits]="hits()" [activeId]="activeId()" [showBook]="notebook() === 'all'" (opened)="open($event)" />
          @if (!hits().length) {
            <div class="flex flex-col items-center gap-2 px-6 py-12 text-center">
              <fo-icon name="notebook" [size]="26" class="text-ink-faint" />
              <p class="text-sm text-ink-muted">{{ store.notes.searchQuery() ? 'No notes match your search.' : 'No notes here yet.' }}</p>
            </div>
          }
        </div>
      </section>

      <section class="editor flex min-h-0 min-w-0 flex-col" aria-label="Note">
        @if (activeId(); as id) {
          <div class="flex items-center border-b border-line">
            <fo-note-header class="min-w-0 flex-1" [noteId]="id" [backLabel]="layout.isDesktop() ? '' : 'Back to list'" (back)="close()" />
            @if (bookOf(id); as b) {
              <a class="btn-ghost mr-2 h-8 shrink-0 px-2.5 text-xs" [routerLink]="['/read', b.id]"><fo-icon name="book-open" [size]="14" /> Open book</a>
            }
          </div>
          <fo-note-editor [noteId]="id" />
        } @else {
          <div class="flex h-full flex-col items-center justify-center gap-2 p-8 text-center">
            <fo-icon name="pencil" [size]="26" class="text-ink-faint" />
            <p class="text-sm text-ink-muted">Pick a note, or start a new one.</p>
          </div>
        }
      </section>
    </div>
  `,
  styles: `
    .notes-grid {
      display: grid;
      grid-template-columns: 15rem 20rem minmax(0, 1fr);
    }
    @media (max-width: 1100px) {
      .notes-grid {
        grid-template-columns: 17rem minmax(0, 1fr);
      }
      .notebooks {
        display: none;
      }
    }
    @media (max-width: 720px) {
      .notes-grid {
        grid-template-columns: minmax(0, 1fr);
      }
      .notes-grid.has-note .list,
      .notes-grid:not(.has-note) .editor {
        display: none;
      }
    }
    .nav-row {
      display: flex;
      height: 2.25rem;
      align-items: center;
      gap: 0.625rem;
      border-radius: 0.5rem;
      padding: 0 0.75rem;
      font-size: 0.875rem;
      color: var(--ink-muted);
    }
    .nav-row:hover {
      background: var(--surface-sunken);
      color: var(--ink);
    }
    .nav-row[aria-current='page'] {
      background: var(--accent-soft);
      color: var(--accent);
      font-weight: 500;
    }
  `,
})
export class NotesPage {
  protected readonly store = inject(AppStore);
  protected readonly notes = inject(NotesService);
  protected readonly layout = inject(LayoutService);
  private readonly router = inject(Router);

  /** `?nb=all|global|<bookId>`, bound by the router. */
  readonly nb = input<string | undefined>(undefined);

  protected readonly notebook = computed<NotebookKey | typeof ALL>(() => {
    const nb = this.nb();
    if (!nb || nb === ALL) return ALL;
    return nb === GLOBAL || this.store.library.book(nb) ? nb : ALL;
  });

  protected readonly notebooks = computed(() => {
    const byNb = this.notes.byNotebook();
    const books = [...byNb.keys()]
      .filter((k) => k !== GLOBAL)
      .map((k) => ({ key: k, label: this.store.library.book(k)?.title ?? 'Removed book', icon: 'book-open' as const, count: byNb.get(k)?.length ?? 0 }))
      .sort((a, b) => a.label.localeCompare(b.label));
    return [
      { key: ALL, label: 'All notes', icon: 'layers' as const, count: this.notes.all().length },
      { key: GLOBAL, label: 'Global notes', icon: 'notebook' as const, count: byNb.get(GLOBAL)?.length ?? 0 },
      ...books,
    ];
  });

  protected readonly hits = computed(() => {
    const nb = this.notebook();
    return this.notes.search(this.store.notes.searchQuery(), nb === ALL ? undefined : nb);
  });

  protected readonly activeId = computed(() => this.notes.activeId(this.notebook()));

  protected bookOf(id: Id): { id: Id } | null {
    const bookId = this.notes.get(id)?.bookId;
    return bookId && this.store.library.book(bookId) ? { id: bookId } : null;
  }

  protected open(id: Id): void {
    this.store.notes.setActive(this.notebook(), id);
  }

  protected close(): void {
    this.store.notes.setActive(this.notebook(), null);
  }

  protected create(): void {
    const nb = this.notebook();
    const note = this.notes.create(nb === ALL ? GLOBAL : nb);
    if (nb === ALL) this.store.notes.setActive(ALL, note.id);
    void this.router.navigate([], { queryParams: { nb: nb === ALL ? ALL : notebookOf(note) }, replaceUrl: true });
  }

  protected valueOf(e: Event): string {
    return e.target instanceof HTMLInputElement ? e.target.value : '';
  }
}
