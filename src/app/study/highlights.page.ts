import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import type { Annotation, Id } from '../core/models';
import { AppStore } from '../core/store/app-store';
import { formatRelative } from '../core/util/format';
import { LayoutService } from '../layout/layout.service';
import { ToastService } from '../shared/services/toast.service';
import { IconComponent } from '../shared/ui/icon.component';
import { COLOR_LABELS, PALETTE_COLORS, markerHex } from '../annotations/annotation-colors';
import { annotationText, isTextMarkup, readingOrder, typeLabel } from '../annotations/annotation.service';
import { annotationsToMarkdown } from '../annotations/export/markdown-export';
import { startAnnotationDrag } from '../notes/note-drag';
import { NotesService } from '../notes/notes.service';
import { FlashcardService } from './flashcards.service';

type HighlightItem = Annotation & { readonly type: 'highlight' | 'underline' | 'strikeout' | 'squiggly' | 'area' };

interface BookGroup {
  readonly bookId: Id;
  readonly title: string;
  readonly items: readonly HighlightItem[];
}

/**
 * Every highlight in the library, grouped by book. Filter by colour, tag,
 * book and text (the filter is persisted). Drag one into a note to quote it.
 */
@Component({
  selector: 'fo-highlights-page',
  imports: [RouterLink, IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block' },
  template: `
    <div class="mx-auto flex w-full max-w-5xl flex-col gap-6 px-5 pt-6 pb-24 sm:px-8 lg:pt-10">
      <header class="flex items-end gap-3">
        <button type="button" class="icon-btn -ml-2 lg:hidden" aria-label="Open navigation" (click)="layout.mobileNavOpen.set(true)">
          <fo-icon name="menu" />
        </button>
        <div class="min-w-0 flex-1">
          <p class="eyebrow mb-1">Study</p>
          <h1 class="font-serif text-3xl leading-tight font-medium tracking-tight text-ink sm:text-4xl">Highlights</h1>
        </div>
        @if (count()) {
          <button type="button" class="btn-secondary shrink-0" (click)="copyMarkdown()">
            <fo-icon name="copy" [size]="16" /> <span class="hidden sm:inline">Copy as Markdown</span>
          </button>
        }
      </header>

      <div class="flex flex-col gap-3">
        <div class="flex flex-wrap items-center gap-2">
          <div class="relative min-w-[12rem] flex-1 sm:max-w-sm">
            <fo-icon name="search" [size]="15" class="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-ink-faint" />
            <label class="sr-only" for="hl-search">Search highlights</label>
            <input id="hl-search" class="field pl-9" placeholder="Search text and comments" [value]="filter().query" (input)="store.study.setHighlightsFilter({ query: valueOf($event) })" />
          </div>
          <div class="flex items-center gap-1" role="group" aria-label="Filter by colour">
            @for (c of palette; track c) {
              <button
                type="button"
                class="color-filter"
                [style.background]="hex(c)"
                [attr.aria-pressed]="filter().colors.includes(c)"
                [attr.aria-label]="labels[c]"
                [title]="labels[c]"
                (click)="toggle('colors', c)"
              ></button>
            }
          </div>
          @if (filtered()) {
            <button type="button" class="btn-ghost h-8 px-2.5 text-xs" (click)="clear()"><fo-icon name="x" [size]="14" /> Clear filters</button>
          }
        </div>
        @if (books().length > 1 || tags().length) {
          <div class="flex flex-wrap gap-1.5">
            @for (b of books(); track b.id) {
              <button type="button" class="chip" [attr.aria-pressed]="filter().bookIds.includes(b.id)" (click)="toggle('bookIds', b.id)">{{ b.title }}</button>
            }
            @for (t of tags(); track t) {
              <button type="button" class="chip" [attr.aria-pressed]="filter().tags.includes(t)" (click)="toggle('tags', t)">#{{ t }}</button>
            }
          </div>
        }
        <p class="text-xs text-ink-muted" aria-live="polite">{{ count() }} {{ count() === 1 ? 'highlight' : 'highlights' }}@if (filtered()) { match } · drag one into a note to quote it</p>
      </div>

      @for (g of groups(); track g.bookId) {
        <section [attr.aria-label]="g.title" class="flex flex-col gap-2">
          <h2 class="flex items-baseline gap-2 font-serif text-xl text-ink">
            <a class="hover:underline" [routerLink]="['/read', g.bookId]">{{ g.title }}</a>
            <span class="font-sans text-xs text-ink-faint">{{ g.items.length }}</span>
          </h2>
          <ul class="flex flex-col gap-2" role="list">
            @for (a of g.items; track a.id) {
              <li class="hl-card" draggable="true" (dragstart)="drag($event, a)" [style.--hl]="hex(a.color)">
                <div class="min-w-0 flex-1">
                  <p class="text-[15px] leading-relaxed text-ink" [class.italic]="a.type === 'area'">{{ text(a) }}</p>
                  @if (a.comment) {
                    <p class="mt-1.5 flex gap-1.5 text-sm text-ink-muted"><fo-icon name="message" [size]="14" class="mt-0.5" /> {{ a.comment }}</p>
                  }
                  <p class="mt-2 flex flex-wrap items-center gap-x-2 text-[11px] text-ink-faint">
                    <a class="hover:text-ink hover:underline" [routerLink]="['/read', a.bookId]" [queryParams]="{ page: a.page }">Page {{ a.page }}</a>
                    <span>· {{ kind(a) }}</span>
                    <span>· {{ when(a.updatedAt) }}</span>
                    @for (t of a.tags; track t) {
                      <span>#{{ t }}</span>
                    }
                  </p>
                </div>
                <div class="hl-actions flex shrink-0 items-start gap-0.5">
                  <button type="button" class="icon-btn h-8 w-8" [attr.aria-pressed]="!!cards.forAnnotation(a.id)" aria-label="Flashcard from this highlight" title="Flashcard" (click)="cards.fromAnnotation(a)">
                    <fo-icon name="cards" [size]="15" />
                  </button>
                  <button type="button" class="icon-btn h-8 w-8" aria-label="Quote in the book's notes" title="Quote in notes" (click)="quote(a)">
                    <fo-icon name="quote" [size]="15" />
                  </button>
                </div>
              </li>
            }
          </ul>
        </section>
      } @empty {
        <div class="flex flex-col items-center gap-3 py-16 text-center">
          <span class="flex h-14 w-14 items-center justify-center rounded-full bg-accent-soft text-accent"><fo-icon name="highlighter" [size]="24" /></span>
          <p class="font-serif text-xl text-ink">{{ filtered() ? 'Nothing matches these filters' : 'No highlights yet' }}</p>
          <p class="max-w-sm text-sm text-ink-muted">
            {{ filtered() ? 'Try another colour, book or word.' : 'Select text in any book and pick a colour. Every highlight shows up here, across your whole library.' }}
          </p>
        </div>
      }
    </div>
  `,
  styles: `
    .hl-card {
      display: flex;
      gap: 0.75rem;
      border-radius: 0.875rem;
      border: 1px solid var(--line);
      border-left: 4px solid var(--hl);
      background: var(--surface-raised);
      padding: 0.875rem 0.75rem 0.875rem 1rem;
      cursor: grab;
    }
    .hl-card:active {
      cursor: grabbing;
    }
    .hl-actions {
      opacity: 0.55;
      transition: opacity 150ms;
    }
    .hl-card:hover .hl-actions,
    .hl-card:focus-within .hl-actions {
      opacity: 1;
    }
    .color-filter {
      height: 1.5rem;
      width: 1.5rem;
      border-radius: 9999px;
      border: 2px solid var(--surface-raised);
      box-shadow: 0 0 0 1px var(--line-strong);
    }
    .color-filter[aria-pressed='true'] {
      box-shadow: 0 0 0 2px var(--accent);
    }
  `,
})
export class HighlightsPage {
  protected readonly store = inject(AppStore);
  protected readonly cards = inject(FlashcardService);
  protected readonly layout = inject(LayoutService);
  private readonly notes = inject(NotesService);
  private readonly toast = inject(ToastService);
  private readonly router = inject(Router);

  protected readonly palette = PALETTE_COLORS;
  protected readonly labels = COLOR_LABELS;
  protected readonly filter = this.store.study.highlightsFilter;
  private readonly now = signal(Date.now());

  private readonly all = computed(() =>
    Object.values(this.store.annotations.items()).filter((a): a is HighlightItem => (isTextMarkup(a) || a.type === 'area') && !!this.store.library.book(a.bookId)),
  );

  protected readonly books = computed(() => {
    const ids = new Set(this.all().map((a) => a.bookId));
    return [...ids].map((id) => ({ id, title: this.store.library.book(id)?.title ?? '' })).sort((a, b) => a.title.localeCompare(b.title));
  });

  protected readonly tags = computed(() => [...new Set(this.all().flatMap((a) => a.tags))].sort());

  protected readonly filtered = computed(() => {
    const f = this.filter();
    return !!(f.query || f.colors.length || f.tags.length || f.bookIds.length);
  });

  private readonly matches = computed(() => {
    const f = this.filter();
    const terms = f.query.toLowerCase().split(/\s+/).filter(Boolean);
    return this.all().filter((a) => {
      if (f.colors.length && !f.colors.includes(a.color)) return false;
      if (f.bookIds.length && !f.bookIds.includes(a.bookId)) return false;
      if (f.tags.length && !f.tags.some((t) => a.tags.includes(t))) return false;
      if (!terms.length) return true;
      const hay = `${annotationText(a)} ${a.comment} ${a.tags.join(' ')}`.toLowerCase();
      return terms.every((t) => hay.includes(t));
    });
  });

  protected readonly count = computed(() => this.matches().length);

  protected readonly groups = computed<BookGroup[]>(() => {
    const map = new Map<Id, HighlightItem[]>();
    for (const a of this.matches()) {
      const list = map.get(a.bookId);
      if (list) list.push(a);
      else map.set(a.bookId, [a]);
    }
    const lastOpened = (id: Id): number => this.store.library.book(id)?.lastOpenedAt ?? 0;
    return [...map.entries()]
      .map(([bookId, items]) => ({ bookId, title: this.store.library.book(bookId)?.title ?? '', items: items.sort(readingOrder) }))
      .sort((a, b) => lastOpened(b.bookId) - lastOpened(a.bookId));
  });

  protected hex(c: string): string {
    return markerHex(c as Annotation['color']);
  }

  protected text(a: HighlightItem): string {
    return annotationText(a) || `Area on page ${a.page}`;
  }

  protected kind(a: HighlightItem): string {
    return typeLabel(a);
  }

  protected when(ts: number): string {
    return formatRelative(ts, this.now());
  }

  protected toggle(key: 'colors' | 'tags' | 'bookIds', value: string): void {
    const list = this.filter()[key];
    this.store.study.setHighlightsFilter({ [key]: list.includes(value) ? list.filter((v) => v !== value) : [...list, value] });
  }

  protected clear(): void {
    this.store.study.setHighlightsFilter({ query: '', colors: [], tags: [], bookIds: [] });
  }

  protected drag(e: DragEvent, a: HighlightItem): void {
    startAnnotationDrag(e, a, this.notes.quoteFor(a));
  }

  protected quote(a: HighlightItem): void {
    this.notes.quote(a);
    this.toast.success('Quoted in the book’s notes', { action: { label: 'Open notes', run: () => this.openNotes(a.bookId) } });
  }

  private openNotes(bookId: Id): void {
    void this.router.navigate(['/notes'], { queryParams: { nb: bookId } });
  }

  protected async copyMarkdown(): Promise<void> {
    const parts = this.groups().map((g) => {
      const book = this.store.library.book(g.bookId);
      return book ? annotationsToMarkdown(book, g.items, { chapterAt: () => null }) : '';
    });
    await navigator.clipboard.writeText(parts.filter(Boolean).join('\n\n---\n\n'));
    this.toast.success(`Copied ${this.count()} highlights as Markdown`);
  }

  protected valueOf(e: Event): string {
    return e.target instanceof HTMLInputElement ? e.target.value : '';
  }
}
