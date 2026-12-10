import { Injectable } from '@angular/core';
import type { Flashcard, Id, PomodoroState, ReadingSession, ReviewLog, StudySnapshot, StudyState, VocabularyEntry } from '../../models';
import { omitKey } from '../../util/object';
import { Slice, entityBinding } from '../slice';

export const DEFAULT_POMODORO: PomodoroState = {
  phase: 'focus',
  status: 'idle',
  endsAt: null,
  remainingMs: 25 * 60_000,
  completedFocus: 0,
  bookId: null,
};

/**
 * Flashcards (SM-2), review logs, reading sessions, vocabulary and the Pomodoro timer.
 * Written through FlashcardService, PomodoroService, ReadingTracker and VocabularyService.
 */
@Injectable({ providedIn: 'root' })
export class StudyStore extends Slice<StudyState, StudySnapshot> {
  constructor() {
    super({
      key: 'study',
      version: 1,
      initial: () => ({
        pomodoro: DEFAULT_POMODORO,
        highlightsFilter: { colors: [], tags: [], bookIds: [], query: '' },
        flashcards: {},
        reviews: {},
        sessions: {},
        vocabulary: {},
      }),
      toSnapshot: (s) => ({ pomodoro: s.pomodoro, highlightsFilter: s.highlightsFilter }),
      withSnapshot: (s, p) => ({ ...s, pomodoro: p.pomodoro, highlightsFilter: p.highlightsFilter }),
      entities: [
        entityBinding<StudyState, 'flashcards'>('flashcards', (s) => s.flashcards, (s, flashcards) => ({ ...s, flashcards })),
        entityBinding<StudyState, 'reviews'>('reviews', (s) => s.reviews, (s, reviews) => ({ ...s, reviews })),
        entityBinding<StudyState, 'sessions'>('sessions', (s) => s.sessions, (s, sessions) => ({ ...s, sessions })),
        entityBinding<StudyState, 'vocabulary'>('vocabulary', (s) => s.vocabulary, (s, vocabulary) => ({ ...s, vocabulary })),
      ],
      migrations: {},
    });
  }

  readonly pomodoro = this.select((s) => s.pomodoro);
  readonly flashcards = this.select((s) => s.flashcards);
  readonly reviews = this.select((s) => s.reviews);
  readonly sessions = this.select((s) => s.sessions);
  readonly vocabulary = this.select((s) => s.vocabulary);
  readonly highlightsFilter = this.select((s) => s.highlightsFilter);

  putCards(cards: readonly Flashcard[]): void {
    if (!cards.length) return;
    this.update('putCards', (s) => {
      const flashcards = { ...s.flashcards };
      for (const c of cards) flashcards[c.id] = c;
      return { ...s, flashcards };
    });
  }

  /** Removes cards and their review logs; returns what was removed, for undo. */
  removeCards(ids: readonly Id[]): { cards: Flashcard[]; reviews: ReviewLog[] } {
    const gone = new Set(ids);
    const removed = { cards: [] as Flashcard[], reviews: [] as ReviewLog[] };
    this.update('removeCards', (s) => {
      let flashcards = s.flashcards;
      let reviews = s.reviews;
      for (const id of ids) {
        const c = s.flashcards[id];
        if (c) {
          removed.cards.push(c);
          flashcards = omitKey(flashcards, id);
        }
      }
      for (const r of Object.values(s.reviews)) {
        if (gone.has(r.cardId)) {
          removed.reviews.push(r);
          reviews = omitKey(reviews, r.id);
        }
      }
      return flashcards === s.flashcards ? s : { ...s, flashcards, reviews };
    });
    return removed;
  }

  restoreCards(cards: readonly Flashcard[], reviews: readonly ReviewLog[]): void {
    this.update('restoreCards', (s) => {
      const flashcards = { ...s.flashcards };
      for (const c of cards) flashcards[c.id] = c;
      const logs = { ...s.reviews };
      for (const r of reviews) logs[r.id] = r;
      return { ...s, flashcards, reviews: logs };
    });
  }

  /** Records a review: the card's new schedule and its log entry, in one step. */
  recordReview(card: Flashcard, log: ReviewLog): void {
    this.update('recordReview', (s) => ({ ...s, flashcards: { ...s.flashcards, [card.id]: card }, reviews: { ...s.reviews, [log.id]: log } }));
  }

  /** Undo a review: put the card back and drop the log. */
  undoReview(card: Flashcard, logId: Id): void {
    this.update('undoReview', (s) => ({ ...s, flashcards: { ...s.flashcards, [card.id]: card }, reviews: omitKey(s.reviews, logId) }));
  }

  putSession(session: ReadingSession): void {
    this.update('putSession', (s) => ({ ...s, sessions: { ...s.sessions, [session.id]: session } }));
  }

  putVocab(entry: VocabularyEntry): void {
    this.update('putVocab', (s) => ({ ...s, vocabulary: { ...s.vocabulary, [entry.id]: entry } }));
  }

  removeVocab(id: Id): void {
    this.update('removeVocab', (s) => (s.vocabulary[id] ? { ...s, vocabulary: omitKey(s.vocabulary, id) } : s));
  }

  setPomodoro(pomodoro: PomodoroState): void {
    this.update('setPomodoro', (s) => ({ ...s, pomodoro }));
  }

  setHighlightsFilter(patch: Partial<StudySnapshot['highlightsFilter']>): void {
    this.update('setHighlightsFilter', (s) => ({ ...s, highlightsFilter: { ...s.highlightsFilter, ...patch } }));
  }

  removeBooks(bookIds: readonly Id[]): void {
    const doomed = new Set<Id | null>(bookIds);
    this.update('removeBooks', (s) => {
      let flashcards = s.flashcards;
      let reviews = s.reviews;
      const removedCards = new Set<Id>();
      for (const c of Object.values(s.flashcards)) {
        if (doomed.has(c.bookId)) {
          flashcards = omitKey(flashcards, c.id);
          removedCards.add(c.id);
        }
      }
      for (const r of Object.values(s.reviews)) if (removedCards.has(r.cardId)) reviews = omitKey(reviews, r.id);
      let sessions = s.sessions;
      for (const x of Object.values(s.sessions)) if (doomed.has(x.bookId)) sessions = omitKey(sessions, x.id);
      let vocabulary = s.vocabulary;
      for (const v of Object.values(s.vocabulary)) {
        if (v.bookId !== null && doomed.has(v.bookId)) vocabulary = { ...vocabulary, [v.id]: { ...v, bookId: null } };
      }
      const pomodoro = s.pomodoro.bookId && doomed.has(s.pomodoro.bookId) ? { ...s.pomodoro, bookId: null } : s.pomodoro;
      const same =
        flashcards === s.flashcards && reviews === s.reviews && sessions === s.sessions && vocabulary === s.vocabulary && pomodoro === s.pomodoro;
      return same ? s : { ...s, flashcards, reviews, sessions, vocabulary, pomodoro };
    });
  }
}
