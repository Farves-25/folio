import { DestroyRef, Injectable, effect, inject, untracked } from '@angular/core';
import type { Id, ReadingSession } from '../core/models';
import { AppStore } from '../core/store/app-store';
import { localDay } from '../core/util/format';
import { newId } from '../core/util/id';
import { ReaderController } from '../reader/reader-controller';
import { ReaderSession } from '../reader/reader-session';

/** No input for this long and reading counts as paused. */
const IDLE_MS = 2 * 60_000;
const TICK_MS = 15_000;
/** Shorter stretches are not saved. */
const MIN_MS = 20_000;

interface Stretch {
  id: Id;
  bookId: Id;
  start: number;
  end: number;
  pages: Set<number>;
}

/**
 * Records reading time for the open book: continuous stretches of activity
 * (tab visible, input in the last 2 minutes), split at midnight, saved every
 * 15 s. Provided by the reader page.
 */
@Injectable()
export class ReadingTracker {
  private readonly store = inject(AppStore);
  private readonly ctrl = inject(ReaderController);
  private readonly session = inject(ReaderSession);

  private current: Stretch | null = null;
  private lastInput = Date.now();

  constructor() {
    const onInput = (): void => {
      this.lastInput = Date.now();
    };
    const onVisibility = (): void => {
      if (document.visibilityState === 'hidden') this.close(Date.now());
      else this.lastInput = Date.now();
    };
    const opts = { passive: true, capture: true };
    for (const ev of ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart'] as const) window.addEventListener(ev, onInput, opts);
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', onVisibility);
    const timer = setInterval(() => this.tick(), TICK_MS);

    // Turning a page is activity, and the page counts as read.
    effect(() => {
      const pages = this.ctrl.visible();
      const ready = this.session.status() === 'ready';
      untracked(() => {
        if (!ready) return;
        this.lastInput = Date.now();
        this.ensure(Date.now());
        for (const p of pages) this.current?.pages.add(p);
      });
    });

    inject(DestroyRef).onDestroy(() => {
      clearInterval(timer);
      for (const ev of ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart'] as const) window.removeEventListener(ev, onInput, opts);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', onVisibility);
      this.close(Date.now());
    });
  }

  private tick(): void {
    const now = Date.now();
    const active = document.visibilityState === 'visible' && now - this.lastInput < IDLE_MS && this.session.status() === 'ready';
    if (!active) {
      // Credit time up to the last input, then stop.
      this.close(Math.min(now, this.lastInput + TICK_MS));
      return;
    }
    this.ensure(now);
    const cur = this.current;
    if (!cur) return;
    if (localDay(cur.start) !== localDay(now)) {
      // Split at midnight.
      const midnight = new Date(now);
      midnight.setHours(0, 0, 0, 0);
      cur.end = midnight.getTime() - 1;
      this.save(cur);
      this.current = { id: newId(), bookId: cur.bookId, start: midnight.getTime(), end: now, pages: new Set(this.ctrl.visible()) };
      return;
    }
    cur.end = now;
    this.save(cur);
  }

  private ensure(now: number): void {
    const bookId = this.ctrl.bookId();
    if (!bookId) return;
    if (this.current && this.current.bookId !== bookId) this.close(now);
    if (!this.current) this.current = { id: newId(), bookId, start: now, end: now, pages: new Set(this.ctrl.visible()) };
  }

  private close(end: number): void {
    const cur = this.current;
    if (!cur) return;
    cur.end = Math.max(cur.end, Math.min(end, Date.now()));
    this.save(cur);
    this.current = null;
  }

  private save(s: Stretch): void {
    if (s.end - s.start < MIN_MS) return;
    const row: ReadingSession = { id: s.id, bookId: s.bookId, start: s.start, end: s.end, day: localDay(s.start), pagesRead: s.pages.size };
    this.store.study.putSession(row);
  }
}
