import type { Entity, Id, Timestamp } from './common.model';

/** SM-2 scheduling state. */
export interface SrsState {
  /** Easiness factor, >= 1.3, starts at 2.5. */
  readonly ease: number;
  /** Current interval in days. */
  readonly interval: number;
  /** Consecutive successful reviews. */
  readonly repetitions: number;
  readonly lapses: number;
  readonly due: Timestamp;
  readonly lastReviewedAt: Timestamp | null;
}

export type FlashcardSource =
  | { readonly kind: 'annotation'; readonly annotationId: Id; readonly page: number }
  | { readonly kind: 'manual' }
  | { readonly kind: 'ai'; readonly page: number | null };

export interface Flashcard extends Entity {
  readonly bookId: Id | null;
  readonly front: string;
  readonly back: string;
  readonly source: FlashcardSource;
  readonly tags: readonly string[];
  readonly suspended: boolean;
  readonly srs: SrsState;
}

/** SM-2 quality grade. */
export type ReviewGrade = 0 | 1 | 2 | 3 | 4 | 5;

export interface ReviewLog {
  readonly id: Id;
  readonly cardId: Id;
  readonly at: Timestamp;
  readonly grade: ReviewGrade;
  readonly prevInterval: number;
  readonly nextInterval: number;
}

/** A continuous stretch of reading, for time-per-book stats and streaks. */
export interface ReadingSession {
  readonly id: Id;
  readonly bookId: Id;
  readonly start: Timestamp;
  readonly end: Timestamp;
  /** Local calendar day, `YYYY-MM-DD`, for streak/goal queries. */
  readonly day: string;
  readonly pagesRead: number;
}

export interface VocabularyEntry extends Entity {
  readonly word: string;
  readonly bookId: Id | null;
  readonly page: number | null;
  readonly context: string;
  readonly definition: string;
  readonly mastered: boolean;
}

/** Cached dictionary API response. */
export interface DictionaryCacheEntry {
  readonly word: string;
  readonly fetchedAt: Timestamp;
  readonly found: boolean;
  /** Normalised payload. */
  readonly meanings: readonly { readonly partOfSpeech: string; readonly definitions: readonly string[] }[];
  readonly phonetic: string;
}

export type PomodoroPhase = 'focus' | 'short-break' | 'long-break';

/**
 * Stored as timestamps, never as a ticking counter, so a running timer resumes
 * correctly after the tab, browser or machine was closed.
 */
export interface PomodoroState {
  readonly phase: PomodoroPhase;
  readonly status: 'idle' | 'running' | 'paused';
  /** When running: the moment the phase ends. */
  readonly endsAt: Timestamp | null;
  /** When paused: time left in the phase. */
  readonly remainingMs: number;
  /** Completed focus sessions in the current cycle. */
  readonly completedFocus: number;
  readonly bookId: Id | null;
}
