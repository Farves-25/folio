import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { VocabularyEntry } from '../core/models';
import { AppStore } from '../core/store/app-store';
import { LayoutService } from '../layout/layout.service';
import { ToastService } from '../shared/services/toast.service';
import { IconComponent } from '../shared/ui/icon.component';
import { DictionaryService } from './dictionary.service';
import { FlashcardService } from './flashcards.service';

type Show = 'learning' | 'mastered' | 'all';

/** Saved words with their definition and the sentence they came from. */
@Component({
  selector: 'fo-vocabulary-page',
  imports: [RouterLink, IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block' },
  template: `
    <div class="mx-auto flex w-full max-w-4xl flex-col gap-6 px-5 pt-6 pb-24 sm:px-8 lg:pt-10">
      <header class="flex items-end gap-3">
        <button type="button" class="icon-btn -ml-2 lg:hidden" aria-label="Open navigation" (click)="layout.mobileNavOpen.set(true)">
          <fo-icon name="menu" />
        </button>
        <div class="min-w-0 flex-1">
          <p class="eyebrow mb-1">Study</p>
          <h1 class="font-serif text-3xl leading-tight font-medium tracking-tight text-ink sm:text-4xl">Vocabulary</h1>
        </div>
        @if (learningWithoutCards().length) {
          <button type="button" class="btn-secondary shrink-0" (click)="makeCards()">
            <fo-icon name="cards" [size]="16" /> <span class="hidden sm:inline">Flashcards for {{ learningWithoutCards().length }} words</span>
          </button>
        }
      </header>

      @if (dict.vocabulary().length) {
        <div class="flex flex-wrap items-center gap-2">
          <div class="relative min-w-[12rem] flex-1 sm:max-w-xs">
            <fo-icon name="search" [size]="15" class="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-ink-faint" />
            <label class="sr-only" for="vocab-search">Search words</label>
            <input id="vocab-search" class="field pl-9" placeholder="Search words" [value]="query()" (input)="query.set(valueOf($event))" />
          </div>
          <div class="segmented" role="radiogroup" aria-label="Show">
            @for (s of shows; track s.id) {
              <button type="button" role="radio" [attr.aria-checked]="show() === s.id" (click)="show.set(s.id)">{{ s.label }} <span class="text-ink-faint">{{ counts()[s.id] }}</span></button>
            }
          </div>
        </div>

        <ul class="grid gap-3 sm:grid-cols-2" role="list">
          @for (v of shown(); track v.id) {
            <li class="word-card" [class.mastered]="v.mastered">
              <div class="flex items-start gap-2">
                <h2 class="min-w-0 flex-1 font-serif text-xl text-ink">{{ v.word }}</h2>
                <button type="button" class="icon-btn h-8 w-8" [attr.aria-pressed]="v.mastered" [attr.aria-label]="v.mastered ? 'Mark as still learning' : 'Mark as mastered'" [title]="v.mastered ? 'Mastered' : 'Mark as mastered'" (click)="dict.update(v, { mastered: !v.mastered })">
                  <fo-icon name="check" [size]="16" />
                </button>
                <button type="button" class="icon-btn h-8 w-8" aria-label="Remove word" title="Remove" (click)="dict.remove(v)"><fo-icon name="trash" [size]="15" /></button>
              </div>
              @if (v.definition) {
                <p class="mt-1 text-sm leading-relaxed text-ink">{{ v.definition }}</p>
              }
              @if (v.context) {
                <p class="mt-2 border-l-2 border-line-strong pl-3 text-xs leading-relaxed text-ink-muted italic">{{ v.context }}</p>
              }
              @if (v.bookId && bookTitle(v); as t) {
                <a class="mt-2 inline-block text-[11px] text-ink-faint hover:text-ink hover:underline" [routerLink]="['/read', v.bookId]" [queryParams]="{ page: v.page ?? 1 }">{{ t }}@if (v.page) { · p. {{ v.page }}}</a>
              }
            </li>
          } @empty {
            <li class="col-span-full py-10 text-center text-sm text-ink-muted">No words here.</li>
          }
        </ul>
      } @else {
        <div class="flex flex-col items-center gap-3 py-16 text-center">
          <span class="flex h-14 w-14 items-center justify-center rounded-full bg-accent-soft text-accent"><fo-icon name="dictionary" [size]="24" /></span>
          <p class="font-serif text-xl text-ink">Your word list is empty</p>
          <p class="max-w-sm text-sm text-ink-muted">Select a word while reading and choose <strong class="font-medium text-ink">Define</strong>. Save it to keep the definition with the sentence you found it in.</p>
        </div>
      }
    </div>
  `,
  styles: `
    .word-card {
      border-radius: 1rem;
      border: 1px solid var(--line);
      background: var(--surface-raised);
      padding: 1rem 1rem 0.875rem 1.125rem;
    }
    .word-card.mastered {
      opacity: 0.7;
    }
  `,
})
export class VocabularyPage {
  protected readonly dict = inject(DictionaryService);
  protected readonly layout = inject(LayoutService);
  private readonly store = inject(AppStore);
  private readonly cards = inject(FlashcardService);
  private readonly toast = inject(ToastService);

  protected readonly shows: readonly { id: Show; label: string }[] = [
    { id: 'learning', label: 'Learning' },
    { id: 'mastered', label: 'Mastered' },
    { id: 'all', label: 'All' },
  ];
  protected readonly show = signal<Show>('learning');
  protected readonly query = signal('');

  protected readonly counts = computed(() => {
    const all = this.dict.vocabulary();
    const mastered = all.filter((v) => v.mastered).length;
    return { learning: all.length - mastered, mastered, all: all.length };
  });

  protected readonly shown = computed(() => {
    const q = this.query().trim().toLowerCase();
    const s = this.show();
    return this.dict.vocabulary().filter((v) => (s === 'all' || v.mastered === (s === 'mastered')) && (!q || v.word.includes(q) || v.definition.toLowerCase().includes(q)));
  });

  protected readonly learningWithoutCards = computed(() => {
    const fronts = new Set(this.cards.all().map((c) => c.front.toLowerCase()));
    return this.dict.vocabulary().filter((v) => !v.mastered && v.definition && !fronts.has(v.word));
  });

  protected bookTitle(v: VocabularyEntry): string {
    return v.bookId ? (this.store.library.book(v.bookId)?.title ?? '') : '';
  }

  protected makeCards(): void {
    const made = this.cards.create(
      this.learningWithoutCards().map((v) => ({
        front: v.word,
        back: v.definition + (v.context ? `\n\n> ${v.context}` : ''),
        bookId: v.bookId && this.store.library.book(v.bookId) ? v.bookId : null,
        source: { kind: 'manual' as const },
        tags: ['vocabulary'],
      })),
    );
    this.toast.success(`${made.length} flashcards added`);
  }

  protected valueOf(e: Event): string {
    return e.target instanceof HTMLInputElement ? e.target.value : '';
  }
}
