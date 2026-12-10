import { ChangeDetectionStrategy, Component, ElementRef, Injector, afterNextRender, computed, effect, inject, untracked, viewChild } from '@angular/core';
import { AppStore } from '../../core/store/app-store';
import { IconComponent } from '../../shared/ui/icon.component';
import { ReaderController } from '../reader-controller';
import { ReaderSession } from '../reader-session';
import { ReaderChrome } from '../services/reader-chrome.service';
import { SearchService } from '../services/search.service';

/** Full-text search: query box, options, results grouped by page, next/previous. */
@Component({
  selector: 'fo-search-panel',
  imports: [IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex h-full flex-col' },
  template: `
    <form class="flex flex-col gap-2 border-b border-line px-3 py-3" role="search" (submit)="$event.preventDefault(); submit()">
      <div class="relative">
        <fo-icon name="search" [size]="15" class="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-ink-faint" />
        <input
          #input
          type="search"
          class="field pr-16 pl-9"
          placeholder="Search in book"
          aria-label="Search in book"
          [value]="search.query()"
          (keydown.enter)="$event.preventDefault(); onEnter($event)"
          (keydown.escape)="clear()"
          enterkeyhint="search"
        />
        <div class="absolute top-1/2 right-1 flex -translate-y-1/2">
          <button type="button" class="icon-btn h-7 w-7" aria-label="Previous result" title="Previous (Shift+Enter)" [disabled]="!search.hits().length" (click)="step(-1)">
            <fo-icon name="chevron-left" [size]="15" />
          </button>
          <button type="button" class="icon-btn h-7 w-7" aria-label="Next result" title="Next (Enter)" [disabled]="!search.hits().length" (click)="step(1)">
            <fo-icon name="chevron-right" [size]="15" />
          </button>
        </div>
      </div>
      <div class="flex items-center gap-1.5">
        <button type="button" class="chip h-6 px-2.5" [attr.aria-pressed]="search.options().caseSensitive" (click)="toggle('caseSensitive')">Aa Match case</button>
        <button type="button" class="chip h-6 px-2.5" [attr.aria-pressed]="search.options().wholeWord" (click)="toggle('wholeWord')">Whole words</button>
      </div>
      <p class="min-h-4 text-[11px] text-ink-muted" aria-live="polite">
        @if (search.scanning()) {
          Searching… {{ percent() }}%
        } @else if (search.query() && search.hits().length === 0) {
          No matches
        } @else if (search.hits().length) {
          {{ search.currentIndex() + 1 }} of {{ search.hits().length }}{{ search.truncated() ? '+' : '' }} {{ search.hits().length === 1 && !search.truncated() ? 'match' : 'matches' }}
        }
      </p>
      @if (search.scanning()) {
        <div class="h-0.5 overflow-hidden rounded bg-line" aria-hidden="true">
          <div class="h-full bg-accent transition-[width]" [style.width.%]="percent()"></div>
        </div>
      }
    </form>

    @if (session.scanned() && !search.hits().length) {
      <p class="m-3 rounded-lg bg-surface-sunken p-3 text-xs leading-relaxed text-ink-muted">
        This looks like a scanned PDF, so its pages may have no searchable text.
      </p>
    }

    <div class="flex-1 overflow-y-auto py-1" role="listbox" aria-label="Search results">
      @for (group of groups(); track group.page) {
        <div class="px-3 pt-3 pb-1 text-[11px] font-semibold tracking-wide text-ink-faint uppercase">Page {{ group.page }}</div>
        @for (hit of group.hits; track hit.hit.id) {
          <button
            type="button"
            role="option"
            [attr.aria-selected]="hit.index === search.currentIndex()"
            class="block w-full px-3 py-2 text-left text-[13px] leading-snug text-ink-muted hover:bg-surface-sunken aria-selected:bg-accent-soft"
            (click)="select(hit.index)"
          >
            {{ hit.hit.before }}<mark class="rounded-sm bg-[var(--hl-yellow)] px-0.5 text-ink">{{ hit.hit.match }}</mark>{{ hit.hit.after }}
          </button>
        }
      }
    </div>
  `,
})
export class SearchPanelComponent {
  protected readonly search = inject(SearchService);
  protected readonly session = inject(ReaderSession);
  private readonly ctrl = inject(ReaderController);
  private readonly store = inject(AppStore);
  private readonly chrome = inject(ReaderChrome);
  private readonly injector = inject(Injector);
  private readonly input = viewChild.required<ElementRef<HTMLInputElement>>('input');

  protected readonly percent = computed(() => Math.round((this.search.scanned() / Math.max(1, this.session.numPages())) * 100));
  protected readonly groups = computed(() => {
    const out: { page: number; hits: { hit: ReturnType<SearchService['hits']>[number]; index: number }[] }[] = [];
    this.search.hits().forEach((hit, index) => {
      const last = out[out.length - 1];
      if (last && last.page === hit.page) last.hits.push({ hit, index });
      else out.push({ page: hit.page, hits: [{ hit, index }] });
    });
    return out;
  });

  constructor() {
    // Ctrl+F may open the sidebar and this panel in the same tick: focus once rendered.
    effect(() => {
      if (!this.chrome.searchFocusPending()) return;
      afterNextRender(
        () => {
          this.chrome.searchFocusPending.set(false);
          this.focus();
        },
        { injector: this.injector },
      );
    });
    // Re-run the last search of this book when the panel first opens.
    effect(() => {
      const ready = this.session.status() === 'ready';
      untracked(() => {
        const last = this.ctrl.view()?.lastSearch ?? '';
        if (ready && last && !this.search.query()) void this.search.search(last, this.ctrl.bookId(), this.ctrl.page());
      });
    });
  }

  focus(): void {
    const el = this.input().nativeElement;
    el.focus();
    el.select();
  }

  protected submit(): void {
    const q = this.input().nativeElement.value;
    if (q !== this.search.query()) void this.search.search(q, this.ctrl.bookId(), this.ctrl.page());
  }

  protected onEnter(e: Event): void {
    const q = this.input().nativeElement.value;
    if (q !== this.search.query() || !this.search.hits().length) {
      void this.search.search(q, this.ctrl.bookId(), this.ctrl.page());
      return;
    }
    this.step((e as KeyboardEvent).shiftKey ? -1 : 1);
  }

  protected step(delta: 1 | -1): void {
    const hit = this.search.step(delta);
    if (hit) this.ctrl.goTo(hit.page);
  }

  protected select(index: number): void {
    const hit = this.search.select(index);
    if (hit) this.ctrl.goTo(hit.page, { push: true });
  }

  protected toggle(key: 'caseSensitive' | 'wholeWord'): void {
    this.search.setOptions({ [key]: !this.search.options()[key] });
    const q = this.search.query();
    if (q) void this.search.search(q, this.ctrl.bookId(), this.ctrl.page());
  }

  protected clear(): void {
    this.input().nativeElement.value = '';
    this.search.clear();
    this.store.reader.setLastSearch(this.ctrl.bookId(), '');
  }
}
