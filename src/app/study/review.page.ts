import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { Flashcard, Id, ReviewGrade } from '../core/models';
import { AppStore } from '../core/store/app-store';
import { IconComponent } from '../shared/ui/icon.component';
import { MarkdownViewComponent } from '../notes/components/markdown-view.component';
import { FlashcardService } from './flashcards.service';
import { GRADE_BUTTONS, formatInterval, review } from './srs';

interface UndoStep {
  readonly queue: readonly Id[];
  readonly done: number;
  readonly again: number;
  readonly revert: () => void;
}

/**
 * One review session: the due cards (optionally one book's), front first,
 * then the answer and four grades. Lapsed cards come back at the end.
 * Keys: Space/Enter show the answer, 1–4 grade, Z undoes.
 */
@Component({
  selector: 'fo-review-page',
  imports: [RouterLink, IconComponent, MarkdownViewComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex min-h-full flex-col', '(document:keydown)': 'onKey($event)' },
  template: `
    <header class="flex shrink-0 items-center gap-3 px-4 py-3 sm:px-6">
      <a routerLink="/flashcards" class="icon-btn" aria-label="End review"><fo-icon name="x" /></a>
      <div class="h-1.5 flex-1 overflow-hidden rounded-full bg-surface-sunken" role="progressbar" aria-label="Session progress" [attr.aria-valuenow]="done()" aria-valuemin="0" [attr.aria-valuemax]="total()">
        <div class="h-full rounded-full bg-accent transition-[width] duration-300" [style.width.%]="total() ? (done() / total()) * 100 : 0"></div>
      </div>
      <span class="text-xs text-ink-muted tabular-nums">{{ done() }} / {{ total() }}</span>
      <button type="button" class="icon-btn" aria-label="Undo last grade (Z)" title="Undo (Z)" [disabled]="!undoStack().length" (click)="undo()">
        <fo-icon name="undo" [size]="17" />
      </button>
    </header>

    <main id="main" class="flex flex-1 flex-col items-center justify-center px-4 pb-10">
      @if (card(); as c) {
        <article class="review-card" aria-live="polite">
          <p class="eyebrow mb-4 text-center">{{ bookTitle(c) }}</p>
          <fo-markdown-view class="text-center text-lg" [source]="c.front" />
          @if (revealed()) {
            <hr class="my-6 border-line" />
            <fo-markdown-view class="fade-in" [source]="c.back" />
            @if (c.source.kind === 'annotation' && c.bookId) {
              <a class="mt-5 inline-flex items-center gap-1 text-xs text-ink-faint hover:text-ink" [routerLink]="['/read', c.bookId]" [queryParams]="{ page: c.source.page }">
                <fo-icon name="book-open" [size]="13" /> See it on page {{ c.source.page }}
              </a>
            }
          }
        </article>

        <div class="mt-8 flex w-full max-w-xl justify-center gap-2">
          @if (!revealed()) {
            <button type="button" class="btn-primary h-12 w-full max-w-xs text-base" (click)="revealed.set(true)" autofocus>
              Show answer <span class="kbd ml-1 border-white/30 bg-transparent text-accent-ink/80">Space</span>
            </button>
          } @else {
            @for (b of grades; track b.grade) {
              <button type="button" class="grade-btn" [attr.data-grade]="b.grade" (click)="grade(c, b.grade)">
                <span class="text-sm font-medium">{{ b.label }}</span>
                <span class="text-[11px] opacity-75">{{ preview(c, b.grade) }}</span>
                <span class="kbd mt-0.5 hidden sm:inline-flex">{{ b.key }}</span>
              </button>
            }
          }
        </div>
      } @else {
        <div class="flex max-w-sm flex-col items-center gap-3 text-center">
          <span class="flex h-14 w-14 items-center justify-center rounded-full bg-accent-soft text-accent"><fo-icon name="check" [size]="26" /></span>
          <h1 class="font-serif text-3xl text-ink">{{ total() ? 'Session complete' : 'Nothing due' }}</h1>
          <p class="text-sm leading-relaxed text-ink-muted">
            @if (total()) {
              You reviewed {{ total() }} {{ total() === 1 ? 'card' : 'cards' }}@if (again()) {, {{ again() }} needed another look}. Come back tomorrow for the next ones.
            } @else {
              No cards are due right now.
            }
          </p>
          <a routerLink="/flashcards" class="btn-secondary mt-2">Back to flashcards</a>
        </div>
      }
    </main>
  `,
  styles: `
    .review-card {
      width: min(100%, 40rem);
      min-height: 15rem;
      border-radius: 1.25rem;
      border: 1px solid var(--line);
      background: var(--surface-raised);
      padding: 2.25rem 2rem;
      box-shadow: var(--shadow-md, 0 10px 30px rgb(0 0 0 / 0.08));
      text-align: left;
    }
    .grade-btn {
      display: flex;
      flex: 1;
      flex-direction: column;
      align-items: center;
      gap: 0.125rem;
      border-radius: 0.75rem;
      border: 1px solid var(--line-strong);
      background: var(--surface-raised);
      padding: 0.6rem 0.5rem;
      color: var(--ink);
      transition: background-color 150ms, border-color 150ms;
    }
    .grade-btn:hover {
      background: var(--surface-sunken);
    }
    .grade-btn[data-grade='1'] {
      color: var(--danger);
    }
    .grade-btn[data-grade='5'] {
      color: var(--accent);
    }
  `,
})
export class ReviewPage {
  private readonly cards = inject(FlashcardService);
  private readonly store = inject(AppStore);

  readonly book = input<string | undefined>(undefined);

  protected readonly grades = GRADE_BUTTONS;
  protected readonly revealed = signal(false);
  /** Card ids still to show, in order. Snapshot at start so new grades don't reshuffle it. */
  private readonly queue = signal<readonly Id[]>([]);
  protected readonly done = signal(0);
  protected readonly again = signal(0);
  protected readonly total = signal(0);
  protected readonly undoStack = signal<readonly UndoStep[]>([]);
  protected readonly card = computed(() => {
    const id = this.queue()[0];
    return id ? this.store.study.flashcards()[id] : undefined;
  });

  constructor() {
    queueMicrotask(() => {
      const b = this.book();
      const due = this.cards.due().filter((c) => !b || c.bookId === b);
      this.queue.set(due.map((c) => c.id));
      this.total.set(due.length);
    });
  }

  protected bookTitle(c: Flashcard): string {
    return c.bookId ? (this.store.library.book(c.bookId)?.title ?? '') : 'Flashcard';
  }

  protected preview(c: Flashcard, g: ReviewGrade): string {
    const now = Date.now();
    return formatInterval(review(c.srs, g, now), now);
  }

  protected grade(c: Flashcard, g: ReviewGrade): void {
    const step: Omit<UndoStep, 'revert'> = { queue: this.queue(), done: this.done(), again: this.again() };
    const revert = this.cards.grade(c, g);
    this.undoStack.update((s) => [...s.slice(-19), { ...step, revert }]);
    const rest = this.queue().slice(1);
    if (g < 3) {
      // Lapsed: show again at the end of this session.
      this.queue.set([...rest, c.id]);
      this.again.update((n) => n + 1);
    } else {
      this.queue.set(rest);
      this.done.update((n) => n + 1);
    }
    this.revealed.set(false);
    if (!this.queue().length) this.cards.refreshNow();
  }

  protected undo(): void {
    const last = this.undoStack().at(-1);
    if (!last) return;
    last.revert();
    this.undoStack.update((s) => s.slice(0, -1));
    this.queue.set(last.queue);
    this.done.set(last.done);
    this.again.set(last.again);
    this.revealed.set(true);
  }

  protected onKey(e: KeyboardEvent): void {
    if (e.ctrlKey || e.metaKey || e.altKey || e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
    const c = this.card();
    if (e.key === 'z' || e.key === 'Z') {
      e.preventDefault();
      this.undo();
      return;
    }
    if (!c) return;
    if (!this.revealed() && (e.key === ' ' || e.key === 'Enter')) {
      e.preventDefault();
      this.revealed.set(true);
      return;
    }
    const b = this.revealed() ? GRADE_BUTTONS.find((x) => x.key === e.key) : undefined;
    if (b) {
      e.preventDefault();
      this.grade(c, b.grade);
    }
  }
}
