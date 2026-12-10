import { Injectable, computed, inject, signal } from '@angular/core';
import type { Annotation, Flashcard, FlashcardSource, Id, ReviewGrade, ReviewLog } from '../core/models';
import { AppStore } from '../core/store/app-store';
import { newId } from '../core/util/id';
import { ToastService } from '../shared/services/toast.service';
import { annotationText } from '../annotations/annotation-text';
import { endOfDay, newSrs, review } from './srs';

export interface CardDraft {
  readonly front: string;
  readonly back: string;
  readonly bookId: Id | null;
  readonly source: FlashcardSource;
  readonly tags?: readonly string[];
}

/** What the card editor dialog opens with. */
export interface CardEditorRequest {
  readonly card: Flashcard | null;
  readonly draft: CardDraft;
}

/** Flashcards: create (by hand, from highlights, from AI), schedule with SM-2, review, undo. */
@Injectable({ providedIn: 'root' })
export class FlashcardService {
  private readonly store = inject(AppStore);
  private readonly toast = inject(ToastService);

  /** Ticks every minute so "due" counts stay current. */
  private readonly now = signal(Date.now());

  readonly all = computed(() => Object.values(this.store.study.flashcards()).sort((a, b) => b.createdAt - a.createdAt));
  readonly due = computed(() => {
    const limit = endOfDay(this.now());
    return this.all()
      .filter((c) => !c.suspended && c.srs.due <= limit)
      .sort((a, b) => a.srs.due - b.srs.due);
  });
  readonly dueCount = computed(() => this.due().length);

  /** The card editor dialog (rendered once, in the shell and the reader). */
  readonly editor = signal<CardEditorRequest | null>(null);

  constructor() {
    setInterval(() => this.now.set(Date.now()), 60_000);
  }

  refreshNow(): void {
    this.now.set(Date.now());
  }

  forAnnotation(id: Id): Flashcard | undefined {
    return this.all().find((c) => c.source.kind === 'annotation' && c.source.annotationId === id);
  }

  create(drafts: readonly CardDraft[]): Flashcard[] {
    const now = Date.now();
    const cards = drafts
      .filter((d) => d.front.trim() && d.back.trim())
      .map(
        (d): Flashcard => ({
          id: newId(),
          bookId: d.bookId,
          front: d.front.trim(),
          back: d.back.trim(),
          source: d.source,
          tags: d.tags ?? [],
          suspended: false,
          srs: newSrs(now),
          createdAt: now,
          updatedAt: now,
        }),
      );
    this.store.study.putCards(cards);
    this.refreshNow();
    return cards;
  }

  update(card: Flashcard, patch: Partial<Pick<Flashcard, 'front' | 'back' | 'tags' | 'suspended'>>): void {
    this.store.study.putCards([{ ...card, ...patch, updatedAt: Date.now() }]);
  }

  remove(ids: readonly Id[]): void {
    const removed = this.store.study.removeCards(ids);
    if (!removed.cards.length) return;
    this.toast.show(removed.cards.length === 1 ? 'Flashcard deleted' : `${removed.cards.length} flashcards deleted`, {
      action: { label: 'Undo', run: () => this.store.study.restoreCards(removed.cards, removed.reviews) },
    });
  }

  /** Grades a card; returns an undo function for the review screen. */
  grade(card: Flashcard, grade: ReviewGrade): () => void {
    const now = Date.now();
    const srs = review(card.srs, grade, now);
    const log: ReviewLog = { id: newId(), cardId: card.id, at: now, grade, prevInterval: card.srs.interval, nextInterval: srs.interval };
    this.store.study.recordReview({ ...card, srs, updatedAt: now }, log);
    return () => this.store.study.undoReview(card, log.id);
  }

  /** Opens the card editor for a new card made from a highlight. */
  fromAnnotation(a: Annotation): void {
    const existing = this.forAnnotation(a.id);
    if (existing) {
      this.editor.set({ card: existing, draft: { front: existing.front, back: existing.back, bookId: existing.bookId, source: existing.source } });
      return;
    }
    const text = annotationText(a);
    this.editor.set({
      card: null,
      draft: {
        front: a.comment.trim() ? a.comment.trim() : '',
        back: text,
        bookId: a.bookId,
        source: { kind: 'annotation', annotationId: a.id, page: a.page },
        tags: a.tags,
      },
    });
  }

  newCard(bookId: Id | null): void {
    this.editor.set({ card: null, draft: { front: '', back: '', bookId, source: { kind: 'manual' } } });
  }

  edit(card: Flashcard): void {
    this.editor.set({ card, draft: { front: card.front, back: card.back, bookId: card.bookId, source: card.source, tags: card.tags } });
  }
}
