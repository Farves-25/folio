import { Injectable, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import type { BookViewState, Id, ReadingMode, SpreadLayout, ZoomMode } from '../core/models';
import { AppStore } from '../core/store/app-store';
import { ThemeService } from '../core/theme/theme.service';
import { ReaderSession } from './reader-session';
import { clampPage, nextPage, prevPage, visiblePages } from './util/spreads';

/** CSS px per PDF point at 100 % (96 dpi screens, 72 pt per inch). */
export const PT_TO_CSS = 96 / 72;
export const ZOOM_STEPS = [0.25, 0.33, 0.5, 0.67, 0.75, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4, 5, 6, 8] as const;

export type TurnDirection = 'next' | 'prev';

/** Implemented by the active reading view when it can animate a turn itself. */
export interface PageTurner {
  turn(direction: TurnDirection): boolean;
}

/** A request for the view to bring a page (and optionally a spot on it) into view. */
export interface JumpRequest {
  readonly page: number;
  /** 0–1 offset within the page (scroll mode). */
  readonly offset: number | null;
  readonly nonce: number;
  readonly smooth: boolean;
}

/**
 * Navigation and view state of the open book. Reads and writes the per-book
 * view in the reader slice, mirrors the page into the URL and routes page
 * turns through the active view so they can animate.
 */
@Injectable()
export class ReaderController {
  private readonly store = inject(AppStore);
  private readonly router = inject(Router);
  private readonly session = inject(ReaderSession);
  private readonly theme = inject(ThemeService);

  readonly bookId = signal<Id>('');
  readonly book = computed(() => this.store.library.book(this.bookId()));
  readonly view = computed<BookViewState | null>(() => this.store.reader.state().books[this.bookId()] ?? null);
  readonly numPages = this.session.numPages;
  readonly page = computed(() => clampPage(this.view()?.page ?? 1, this.numPages() || 1));
  readonly mode = computed<ReadingMode>(() => this.view()?.mode ?? 'book');
  readonly layoutPref = computed<SpreadLayout>(() => this.view()?.layout ?? 'auto');
  readonly zoom = computed(() => this.view()?.zoom ?? { mode: 'fit-page' as ZoomMode, scale: 1 });
  readonly bookmarks = computed(() => this.view()?.bookmarks ?? []);
  readonly isBookmarked = computed(() => this.visible().some((p) => this.bookmarks().some((b) => b.page === p)));

  /** Set by the active view: two pages side by side right now. */
  readonly spread = signal(false);
  /** Set by the active view: CSS px per PDF point actually used. */
  readonly effectiveScale = signal(PT_TO_CSS);
  /** Set by the scroll view; paged views derive it from the spread. */
  readonly scrollVisible = signal<readonly number[]>([]);

  readonly visible = computed(() =>
    this.mode() === 'scroll' && this.scrollVisible().length
      ? this.scrollVisible()
      : visiblePages(this.page(), this.numPages() || 1, this.mode() !== 'single' && this.spread()),
  );
  readonly lastVisible = computed(() => Math.max(...this.visible(), this.page()));
  readonly progress = computed(() => (this.numPages() ? this.lastVisible() / this.numPages() : 0));
  readonly chapter = computed(() => this.session.chapterAt(this.page()));

  readonly reducedMotion = this.theme.reducedMotion;
  readonly jump = signal<JumpRequest | null>(null);
  /** Polite live-region text for screen readers. */
  readonly announcement = signal('');

  private turner: PageTurner | null = null;
  private jumpNonce = 0;
  private urlTimer: ReturnType<typeof setTimeout> | null = null;

  registerTurner(turner: PageTurner): () => void {
    this.turner = turner;
    return () => {
      if (this.turner === turner) this.turner = null;
    };
  }

  private paged(): boolean {
    return this.mode() !== 'scroll';
  }

  private spreadOn(): boolean {
    return this.mode() === 'book' && this.spread();
  }

  canNext(): boolean {
    return nextPage(this.page(), this.numPages(), this.spreadOn()) !== null;
  }

  canPrev(): boolean {
    return prevPage(this.page(), this.numPages(), this.spreadOn()) !== null;
  }

  next(): void {
    if (this.paged() && this.turner?.turn('next')) return;
    const target = nextPage(this.page(), this.numPages(), this.paged() && this.spreadOn());
    if (target !== null) this.goTo(target, { smooth: true });
  }

  prev(): void {
    if (this.paged() && this.turner?.turn('prev')) return;
    const target = prevPage(this.page(), this.numPages(), this.paged() && this.spreadOn());
    if (target !== null) this.goTo(target, { smooth: true });
  }

  first(): void {
    this.goTo(1, { push: true });
  }

  last(): void {
    this.goTo(this.numPages(), { push: true });
  }

  /**
   * Show a page. `push` adds a browser-history entry (jumps such as outline,
   * search or go-to-page) so Back returns to where the reader was.
   */
  goTo(page: number, opts: { push?: boolean; offset?: number | null; smooth?: boolean } = {}): void {
    const id = this.bookId();
    const n = this.numPages();
    if (!id || !n) return;
    const target = clampPage(page, n);
    const changed = target !== this.page();
    const push = !!opts.push && changed;
    // Make sure the entry we leave records the page we were on.
    if (push) this.syncUrl(this.page(), false);
    this.store.reader.setPage(id, target);
    this.jump.set({ page: target, offset: opts.offset ?? null, nonce: ++this.jumpNonce, smooth: !!opts.smooth && !this.reducedMotion() });
    this.afterPageChange(push);
    if (push) this.syncUrl(target, true);
  }

  /** Called by the scroll view while the user scrolls: no jump back, no history. */
  setPageFromScroll(page: number, offset: number): void {
    const id = this.bookId();
    if (!id) return;
    const target = clampPage(page, this.numPages());
    this.store.reader.setScroll(id, 0, offset);
    if (target === this.page()) return;
    this.store.reader.setPage(id, target);
    this.afterPageChange(false);
  }

  setMode(mode: ReadingMode): void {
    this.store.reader.setMode(this.bookId(), mode);
    this.jump.set({ page: this.page(), offset: null, nonce: ++this.jumpNonce, smooth: false });
  }

  setLayout(layout: SpreadLayout): void {
    this.store.reader.setLayout(this.bookId(), layout);
  }

  setZoom(mode: ZoomMode, scale = this.zoom().scale): void {
    this.store.reader.setZoom(this.bookId(), mode, scale);
  }

  /** Current zoom as a percentage of 100 % (1 = 100 %). */
  readonly zoomPercent = computed(() => this.effectiveScale() / PT_TO_CSS);

  zoomBy(factor: number): void {
    this.setZoom('custom', Math.min(8, Math.max(0.25, this.zoomPercent() * factor)));
  }

  zoomStep(direction: 1 | -1): void {
    const current = this.zoomPercent();
    const steps = direction > 0 ? ZOOM_STEPS.filter((s) => s > current * 1.01) : ZOOM_STEPS.filter((s) => s < current * 0.99).reverse();
    const next = steps[0];
    if (next !== undefined) this.setZoom('custom', next);
  }

  toggleBookmark(): void {
    const page = this.visible()[0] ?? this.page();
    const existing = this.bookmarks().find((b) => this.visible().includes(b.page));
    const chapter = this.session.chapterAt(page);
    this.store.reader.toggleBookmark(this.bookId(), existing?.page ?? page, chapter ? `${chapter.title} · p. ${page}` : `Page ${page}`);
  }

  /** Mirror the URL `?page=` into the reader (Back/Forward buttons, typed URLs). */
  applyUrlPage(page: number | null): void {
    if (page === null || !this.numPages()) return;
    const target = clampPage(page, this.numPages());
    if (target !== this.page()) {
      this.store.reader.setPage(this.bookId(), target);
      this.jump.set({ page: target, offset: null, nonce: ++this.jumpNonce, smooth: false });
      this.afterPageChange(false);
    }
  }

  private afterPageChange(pushed: boolean | undefined): void {
    const id = this.bookId();
    this.store.library.setProgress(id, this.lastVisible());
    const n = this.numPages();
    const pages = this.visible();
    this.announcement.set(pages.length > 1 ? `Pages ${pages[0]}–${pages[pages.length - 1]} of ${n}` : `Page ${pages[0] ?? this.page()} of ${n}`);
    if (!pushed) this.scheduleUrl();
  }

  private scheduleUrl(): void {
    if (this.urlTimer) clearTimeout(this.urlTimer);
    this.urlTimer = setTimeout(() => this.syncUrl(this.page(), false), 250);
  }

  syncUrl(page: number, push: boolean): void {
    if (this.urlTimer) {
      clearTimeout(this.urlTimer);
      this.urlTimer = null;
    }
    const id = this.bookId();
    if (!id) return;
    const current = this.router.parseUrl(this.router.url);
    if (current.queryParams['page'] === String(page) && !push) return;
    void this.router.navigate(['/read', id], { queryParams: { page }, replaceUrl: !push });
  }
}
