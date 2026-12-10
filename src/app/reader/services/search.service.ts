import { Injectable, computed, inject, signal } from '@angular/core';
import type { Id } from '../../core/models';
import { AppStore } from '../../core/store/app-store';
import { ReaderSession, type PageText } from '../reader-session';

export interface HitPart {
  /** Index of the text item (= text-layer span). */
  readonly item: number;
  readonly start: number;
  readonly end: number;
}

export interface SearchHit {
  readonly id: string;
  readonly page: number;
  readonly parts: readonly HitPart[];
  readonly before: string;
  readonly match: string;
  readonly after: string;
}

export interface SearchOptions {
  readonly caseSensitive: boolean;
  readonly wholeWord: boolean;
}

const MAX_HITS = 2000;
const WORD = /[\p{L}\p{N}_]/u;

/** One char → one char folding (case and accents), so offsets map 1:1 onto the original text. */
function fold(text: string, caseSensitive: boolean): string {
  let out = '';
  for (const ch of text) {
    let f = ch.normalize('NFD').replace(/\p{M}/gu, '');
    if (!caseSensitive) f = f.toLocaleLowerCase();
    out += f.length === ch.length ? f : ch;
  }
  return out;
}

export function findInText(text: PageText, query: string, opts: SearchOptions): { start: number; end: number }[] {
  const q = fold(query.trim().replace(/\s+/g, ' '), opts.caseSensitive);
  if (!q) return [];
  const hay = fold(text.text.replace(/\s/g, ' '), opts.caseSensitive);
  const out: { start: number; end: number }[] = [];
  let from = 0;
  for (;;) {
    const i = hay.indexOf(q, from);
    if (i < 0) break;
    const end = i + q.length;
    const okStart = !opts.wholeWord || i === 0 || !WORD.test(hay[i - 1] ?? '');
    const okEnd = !opts.wholeWord || end >= hay.length || !WORD.test(hay[end] ?? '');
    if (okStart && okEnd) out.push({ start: i, end });
    from = i + Math.max(1, q.length);
  }
  return out;
}

/** Split a range of the joined page text into per-item ranges. */
export function splitIntoItems(text: PageText, start: number, end: number): HitPart[] {
  const parts: HitPart[] = [];
  for (let i = 0; i < text.starts.length; i++) {
    const s = text.starts[i] ?? 0;
    const e = s + (text.items[i]?.length ?? 0);
    if (e <= start || s >= end) continue;
    parts.push({ item: i, start: Math.max(start, s) - s, end: Math.min(end, e) - s });
  }
  return parts;
}

/**
 * Full-text search of the open book. Pages are scanned progressively from the
 * current page onwards (yielding to the UI), so 500+ page books stay responsive
 * and nearby hits appear first.
 */
@Injectable()
export class SearchService {
  private readonly session = inject(ReaderSession);
  private readonly store = inject(AppStore);

  readonly query = signal('');
  readonly options = signal<SearchOptions>({ caseSensitive: false, wholeWord: false });
  readonly hits = signal<readonly SearchHit[]>([]);
  readonly scanning = signal(false);
  readonly scanned = signal(0);
  readonly currentIndex = signal(-1);
  readonly truncated = signal(false);
  readonly currentHit = computed(() => this.hits()[this.currentIndex()] ?? null);
  readonly byPage = computed(() => {
    const map = new Map<number, SearchHit[]>();
    for (const h of this.hits()) {
      const list = map.get(h.page);
      if (list) list.push(h);
      else map.set(h.page, [h]);
    }
    return map;
  });

  private run = 0;

  hitsOnPage(page: number): readonly SearchHit[] {
    return this.byPage().get(page) ?? [];
  }

  async search(query: string, bookId: Id, fromPage: number): Promise<void> {
    const id = ++this.run;
    this.query.set(query);
    this.store.reader.setLastSearch(bookId, query);
    this.hits.set([]);
    this.currentIndex.set(-1);
    this.scanned.set(0);
    this.truncated.set(false);
    const n = this.session.numPages();
    if (!query.trim() || !n) {
      this.scanning.set(false);
      return;
    }
    this.scanning.set(true);
    const opts = this.options();
    const found: SearchHit[] = [];
    // Scan in page order, but publish as we go so early pages show up first.
    let lastPublish = performance.now();
    for (let page = 1; page <= n; page++) {
      if (id !== this.run) return;
      let text: PageText;
      try {
        text = await this.session.pageText(page);
      } catch {
        continue;
      }
      for (const m of findInText(text, query, opts)) {
        const before = text.text.slice(Math.max(0, m.start - 48), m.start);
        const after = text.text.slice(m.end, m.end + 64);
        found.push({
          id: `${page}:${m.start}`,
          page,
          parts: splitIntoItems(text, m.start, m.end),
          before: (m.start > 48 ? '…' : '') + before.trimStart(),
          match: text.text.slice(m.start, m.end),
          after: after.trimEnd() + (m.end + 64 < text.text.length ? '…' : ''),
        });
        if (found.length >= MAX_HITS) break;
      }
      this.scanned.set(page);
      if (found.length >= MAX_HITS) {
        this.truncated.set(true);
        break;
      }
      if (performance.now() - lastPublish > 120 || page === n) {
        this.hits.set([...found]);
        if (this.currentIndex() < 0) this.selectFirstFrom(fromPage);
        lastPublish = performance.now();
        await new Promise<void>((r) => setTimeout(r, 0));
      }
    }
    if (id !== this.run) return;
    this.hits.set(found);
    if (this.currentIndex() < 0) this.selectFirstFrom(fromPage);
    this.scanning.set(false);
  }

  clear(): void {
    this.run++;
    this.query.set('');
    this.hits.set([]);
    this.currentIndex.set(-1);
    this.scanning.set(false);
    this.scanned.set(0);
  }

  setOptions(patch: Partial<SearchOptions>): void {
    this.options.update((o) => ({ ...o, ...patch }));
  }

  /** Move the current hit; returns it so the caller can navigate. */
  step(delta: 1 | -1): SearchHit | null {
    const n = this.hits().length;
    if (!n) return null;
    const next = (this.currentIndex() + delta + n) % n;
    this.currentIndex.set(next);
    return this.hits()[next] ?? null;
  }

  select(index: number): SearchHit | null {
    if (index < 0 || index >= this.hits().length) return null;
    this.currentIndex.set(index);
    return this.hits()[index] ?? null;
  }

  private selectFirstFrom(page: number): void {
    const hits = this.hits();
    if (!hits.length) return;
    const i = hits.findIndex((h) => h.page >= page);
    // Only claim a "current" hit once one at/after the reading position is known.
    if (i >= 0) this.currentIndex.set(i);
  }
}
