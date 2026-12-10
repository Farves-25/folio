import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import type { Flashcard, Id } from '../core/models';
import { AppStore } from '../core/store/app-store';
import { LayoutService } from '../layout/layout.service';
import { IconComponent } from '../shared/ui/icon.component';
import { type MenuEntry, MenuComponent } from '../shared/ui/menu.component';
import { FlashcardService } from './flashcards.service';
import { DAY_MS, endOfDay } from './srs';

/** All flashcards, by book: due counts, a review button, editing. `?book=` filters. */
@Component({
  selector: 'fo-flashcards-page',
  imports: [RouterLink, IconComponent, MenuComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block' },
  template: `
    <div class="mx-auto flex w-full max-w-5xl flex-col gap-7 px-5 pt-6 pb-24 sm:px-8 lg:pt-10">
      <header class="flex items-end gap-3">
        <button type="button" class="icon-btn -ml-2 lg:hidden" aria-label="Open navigation" (click)="layout.mobileNavOpen.set(true)">
          <fo-icon name="menu" />
        </button>
        <div class="min-w-0 flex-1">
          <p class="eyebrow mb-1">Study</p>
          <h1 class="font-serif text-3xl leading-tight font-medium tracking-tight text-ink sm:text-4xl">Flashcards</h1>
        </div>
        <button type="button" class="btn-secondary shrink-0" (click)="cards.newCard(book() ?? null)">
          <fo-icon name="plus" [size]="16" /> <span class="hidden sm:inline">New card</span>
        </button>
      </header>

      <section class="review-hero" aria-labelledby="due-h">
        <div class="min-w-0 flex-1">
          <h2 id="due-h" class="font-serif text-2xl text-ink">
            @if (dueHere().length) {
              {{ dueHere().length }} {{ dueHere().length === 1 ? 'card' : 'cards' }} to review
            } @else if (shown().length) {
              All caught up
            } @else {
              No flashcards yet
            }
          </h2>
          <p class="mt-1 text-sm text-ink-muted">
            @if (dueHere().length) {
              Spaced repetition (SM-2) shows each card just before you would forget it.
            } @else if (shown().length) {
              Next card {{ nextDue() }}.
            } @else {
              Select text while reading and choose <strong class="font-medium text-ink">Create flashcard</strong>, or use the card button on any highlight.
            }
          </p>
        </div>
        @if (dueHere().length) {
          <a class="btn-primary h-11 px-5 text-base" [routerLink]="['/flashcards/review']" [queryParams]="book() ? { book: book() } : {}">
            <fo-icon name="play" [size]="17" /> Review now
          </a>
        }
      </section>

      @if (decks().length > 1) {
        <div class="flex flex-wrap gap-1.5" role="group" aria-label="Filter by book">
          <a class="chip" [routerLink]="[]" [queryParams]="{}" [attr.aria-pressed]="!book()">All books</a>
          @for (d of decks(); track d.key) {
            <a class="chip" [routerLink]="[]" [queryParams]="{ book: d.key }" [attr.aria-pressed]="book() === d.key">
              {{ d.label }} <span class="text-ink-faint">{{ d.count }}</span>
              @if (d.due) {
                <span class="rounded-full bg-accent px-1.5 text-[10px] text-accent-ink">{{ d.due }}</span>
              }
            </a>
          }
        </div>
      }

      @if (shown().length) {
        <ul class="flex flex-col divide-y divide-line rounded-2xl border border-line bg-surface-raised" role="list">
          @for (c of shown(); track c.id) {
            <li class="flex items-start gap-3 px-4 py-3.5" [class.opacity-55]="c.suspended">
              <div class="min-w-0 flex-1">
                <p class="line-clamp-2 text-sm font-medium text-ink">{{ c.front }}</p>
                <p class="mt-0.5 line-clamp-2 text-sm text-ink-muted">{{ c.back }}</p>
                <p class="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-ink-faint">
                  <span [class.text-accent]="isDue(c)" [class.font-medium]="isDue(c)">{{ c.suspended ? 'Suspended' : dueLabel(c) }}</span>
                  @if (!book() && c.bookId) {
                    <span>· {{ bookTitle(c.bookId) }}</span>
                  }
                  @if (c.source.kind === 'annotation') {
                    <a class="hover:text-ink hover:underline" [routerLink]="['/read', c.bookId]" [queryParams]="{ page: c.source.page }">· p. {{ c.source.page }}</a>
                  }
                  @if (c.source.kind === 'ai') {
                    <span>· <fo-icon name="sparkles" [size]="11" /> AI</span>
                  }
                  @for (t of c.tags; track t) {
                    <span>#{{ t }}</span>
                  }
                </p>
              </div>
              <fo-menu label="Card actions" [entries]="menuFor(c)" />
            </li>
          }
        </ul>
      }
    </div>
  `,
  styles: `
    .review-hero {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 1.25rem;
      border-radius: 1.25rem;
      border: 1px solid var(--line);
      background: linear-gradient(135deg, var(--accent-soft), var(--surface-raised) 70%);
      padding: 1.5rem 1.75rem;
    }
  `,
})
export class FlashcardsPage {
  protected readonly cards = inject(FlashcardService);
  protected readonly layout = inject(LayoutService);
  private readonly store = inject(AppStore);
  private readonly router = inject(Router);

  readonly book = input<string | undefined>(undefined);

  protected readonly shown = computed(() => {
    const b = this.book();
    return b ? this.cards.all().filter((c) => c.bookId === b) : this.cards.all();
  });
  protected readonly dueHere = computed(() => {
    const b = this.book();
    return b ? this.cards.due().filter((c) => c.bookId === b) : this.cards.due();
  });

  protected readonly decks = computed(() => {
    const map = new Map<string, { key: string; label: string; count: number; due: number }>();
    const due = new Set(this.cards.due().map((c) => c.id));
    for (const c of this.cards.all()) {
      const key = c.bookId ?? 'none';
      const d = map.get(key) ?? { key, label: c.bookId ? this.bookTitle(c.bookId) : 'No book', count: 0, due: 0 };
      d.count++;
      if (due.has(c.id)) d.due++;
      map.set(key, d);
    }
    return [...map.values()].filter((d) => d.key !== 'none').sort((a, b) => a.label.localeCompare(b.label));
  });

  protected readonly nextDue = computed(() => {
    const next = this.shown()
      .filter((c) => !c.suspended)
      .reduce((m, c) => Math.min(m, c.srs.due), Infinity);
    if (!Number.isFinite(next)) return 'not scheduled';
    const days = Math.round((endOfDay(next) - endOfDay(Date.now())) / DAY_MS);
    return days <= 1 ? 'tomorrow' : `in ${days} days`;
  });

  protected isDue(c: Flashcard): boolean {
    return !c.suspended && c.srs.due <= endOfDay(Date.now());
  }

  protected dueLabel(c: Flashcard): string {
    if (c.srs.lastReviewedAt === null) return 'New';
    if (this.isDue(c)) return 'Due today';
    const days = Math.round((endOfDay(c.srs.due) - endOfDay(Date.now())) / DAY_MS);
    return days === 1 ? 'Due tomorrow' : `Due in ${days} days`;
  }

  protected bookTitle(id: Id): string {
    return this.store.library.book(id)?.title ?? 'Removed book';
  }

  protected menuFor(c: Flashcard): () => MenuEntry[] {
    return () => [
      { label: 'Edit', icon: 'pencil', run: () => this.cards.edit(c) },
      { label: c.suspended ? 'Resume reviews' : 'Suspend', icon: c.suspended ? 'play' : 'pause', run: () => this.cards.update(c, { suspended: !c.suspended }) },
      ...(c.source.kind === 'annotation' && c.bookId
        ? [{ label: 'Open highlight', icon: 'book-open' as const, run: () => void this.router.navigate(['/read', c.bookId], { queryParams: { page: c.source.kind === 'annotation' ? c.source.page : 1 } }) }]
        : []),
      { kind: 'separator' },
      { label: 'Delete', icon: 'trash', danger: true, run: () => this.cards.remove([c.id]) },
    ];
  }
}
