import { ChangeDetectionStrategy, Component, ElementRef, type OnDestroy, afterNextRender, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { ReaderController } from '../reader-controller';
import { ReaderSession } from '../reader-session';
import { PageThumbnailComponent } from './page-thumbnail.component';

const THUMB_W = 104;
const LABEL_H = 26;
const GAP = 14;

/** Virtualised thumbnail grid (fine for books with thousands of pages). */
@Component({
  selector: 'fo-thumbnails-panel',
  imports: [PageThumbnailComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block h-full' },
  template: `
    <div #scroller class="h-full overflow-y-auto px-3 py-3" (scroll)="onScroll()" role="listbox" aria-label="Pages">
      <div class="relative" [style.height.px]="totalHeight()">
        @for (cell of cells(); track cell.page) {
          <button
            type="button"
            role="option"
            class="thumb-cell absolute flex flex-col items-center gap-1.5 rounded-lg p-1 outline-none"
            [style.left.px]="cell.x"
            [style.top.px]="cell.y"
            [style.width.px]="cellW()"
            [attr.aria-selected]="cell.current"
            [attr.aria-label]="'Page ' + cell.page"
            (click)="go(cell.page)"
          >
            <fo-page-thumbnail [page]="cell.page" [width]="thumbW" [height]="thumbH()" />
            <span class="flex items-center gap-1 text-[11px] tabular-nums" [class.text-accent]="cell.current" [class.font-semibold]="cell.current" [class.text-ink-muted]="!cell.current">
              @if (cell.bookmarked) {
                <span class="inline-block h-2.5 w-1.5 rounded-b-[1px] bg-accent" aria-label="Bookmarked"></span>
              }
              {{ cell.page }}
            </span>
          </button>
        }
      </div>
    </div>
  `,
  styles: `
    .thumb-cell:hover fo-page-thumbnail,
    .thumb-cell:focus-visible fo-page-thumbnail {
      box-shadow: 0 0 0 2px var(--line-strong);
    }
    .thumb-cell[aria-selected='true'] fo-page-thumbnail {
      box-shadow: 0 0 0 2px var(--accent);
    }
  `,
})
export class ThumbnailsPanelComponent implements OnDestroy {
  private readonly session = inject(ReaderSession);
  private readonly ctrl = inject(ReaderController);
  private readonly scroller = viewChild.required<ElementRef<HTMLDivElement>>('scroller');
  protected readonly thumbW = THUMB_W;
  private readonly width = signal(260);
  private readonly height = signal(600);
  private readonly scrollTop = signal(0);
  private observer: ResizeObserver | null = null;
  private centered = false;

  protected readonly thumbH = computed(() => {
    const s = this.session.sizeOf(1);
    return Math.round((THUMB_W * s.height) / s.width);
  });
  protected readonly cellW = computed(() => THUMB_W + 8);
  private readonly cols = computed(() => Math.max(1, Math.floor((this.width() + GAP) / (this.cellW() + GAP))));
  private readonly rowH = computed(() => this.thumbH() + LABEL_H + GAP);
  protected readonly totalHeight = computed(() => Math.ceil(this.session.numPages() / this.cols()) * this.rowH());

  protected readonly cells = computed(() => {
    const n = this.session.numPages();
    const cols = this.cols();
    const rowH = this.rowH();
    const top = this.scrollTop();
    const firstRow = Math.max(0, Math.floor(top / rowH) - 2);
    const lastRow = Math.ceil((top + this.height()) / rowH) + 2;
    const visible = new Set(this.ctrl.visible());
    const marks = new Set(this.ctrl.bookmarks().map((b) => b.page));
    const offsetX = Math.max(0, (this.width() - (cols * this.cellW() + (cols - 1) * GAP)) / 2);
    const out = [];
    for (let row = firstRow; row <= lastRow; row++) {
      for (let c = 0; c < cols; c++) {
        const page = row * cols + c + 1;
        if (page > n) break;
        out.push({ page, x: offsetX + c * (this.cellW() + GAP), y: row * rowH, current: visible.has(page), bookmarked: marks.has(page) });
      }
    }
    return out;
  });

  constructor() {
    afterNextRender(() => {
      const el = this.scroller().nativeElement;
      this.observer = new ResizeObserver(([e]) => {
        if (!e) return;
        this.width.set(e.contentRect.width);
        this.height.set(e.contentRect.height);
      });
      this.observer.observe(el);
    });
    // Keep the current page in view.
    effect(() => {
      const page = this.ctrl.page();
      const rowH = this.rowH();
      const cols = this.cols();
      untracked(() => {
        const el = this.scroller().nativeElement;
        const y = Math.floor((page - 1) / cols) * rowH;
        if (!this.centered || y < el.scrollTop || y + rowH > el.scrollTop + el.clientHeight) {
          el.scrollTop = Math.max(0, y - el.clientHeight / 2 + rowH / 2);
          this.scrollTop.set(el.scrollTop);
          this.centered = true;
        }
      });
    });
  }

  ngOnDestroy(): void {
    this.observer?.disconnect();
  }

  protected onScroll(): void {
    this.scrollTop.set(this.scroller().nativeElement.scrollTop);
  }

  protected go(page: number): void {
    this.ctrl.goTo(page, { push: true });
  }
}
