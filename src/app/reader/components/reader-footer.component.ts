import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { IconComponent } from '../../shared/ui/icon.component';
import { ReaderController } from '../reader-controller';
import { ReaderSession } from '../reader-session';
import { PageThumbnailComponent } from './page-thumbnail.component';

/** Reading progress with a page scrubber (hover/drag previews the target page). */
@Component({
  selector: 'fo-reader-footer',
  imports: [IconComponent, PageThumbnailComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block' },
  template: `
    <div class="flex h-12 items-center gap-2 px-3 sm:gap-4 sm:px-5">
      <button type="button" class="icon-btn h-8 w-8" aria-label="Previous page" title="Previous (←)" [disabled]="!ctrl.canPrev()" (click)="ctrl.prev()">
        <fo-icon name="chevron-left" [size]="17" />
      </button>
      <span class="hidden w-24 shrink-0 text-xs text-ink-muted tabular-nums sm:block">Page {{ ctrl.page() }} of {{ n() }}</span>
      <div class="relative flex-1" (pointermove)="onHover($event)" (pointerleave)="hoverPage.set(null)">
        @for (b of ctrl.bookmarks(); track b.id) {
          <span class="pointer-events-none absolute top-1/2 h-2.5 w-[3px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-accent/70" [style.left.%]="pos(b.page)" aria-hidden="true"></span>
        }
        <input
          type="range"
          class="scrubber w-full"
          min="1"
          [max]="n()"
          step="1"
          [value]="scrubPage() ?? ctrl.page()"
          [style.--fill]="fill()"
          aria-label="Page"
          [attr.aria-valuetext]="'Page ' + (scrubPage() ?? ctrl.page()) + ' of ' + n()"
          (input)="onScrub($event)"
          (change)="onCommit($event)"
          (keydown)="$event.stopPropagation()"
        />
        @if (preview(); as p) {
          <div class="scrub-preview pointer-events-none absolute bottom-7 z-20 flex -translate-x-1/2 flex-col items-center gap-1.5 rounded-xl border border-line bg-surface-raised p-2 shadow-lg" [style.left.%]="pos(p)">
            <fo-page-thumbnail [page]="p" [width]="84" [height]="thumbH()" [priority]="1" />
            <span class="max-w-36 truncate text-[11px] font-medium text-ink tabular-nums">{{ p }} · {{ chapterOf(p) }}</span>
          </div>
        }
      </div>
      <span class="w-10 shrink-0 text-right text-xs text-ink-muted tabular-nums">{{ percent() }}%</span>
      <button type="button" class="icon-btn h-8 w-8" aria-label="Next page" title="Next (→)" [disabled]="!ctrl.canNext()" (click)="ctrl.next()">
        <fo-icon name="chevron-right" [size]="17" />
      </button>
    </div>
  `,
})
export class ReaderFooterComponent {
  protected readonly ctrl = inject(ReaderController);
  private readonly session = inject(ReaderSession);
  protected readonly n = computed(() => Math.max(1, this.session.numPages()));
  protected readonly scrubPage = signal<number | null>(null);
  protected readonly hoverPage = signal<number | null>(null);
  protected readonly preview = computed(() => this.scrubPage() ?? this.hoverPage());
  protected readonly percent = computed(() => Math.round(this.ctrl.progress() * 100));
  protected readonly fill = computed(() => `${this.pos(this.scrubPage() ?? this.ctrl.lastVisible())}%`);
  protected readonly thumbH = computed(() => {
    const s = this.session.sizeOf(1);
    return Math.round((84 * s.height) / s.width);
  });

  protected pos(page: number): number {
    const n = this.n();
    return n <= 1 ? 100 : ((page - 1) / (n - 1)) * 100;
  }

  protected chapterOf(page: number): string {
    return this.session.chapterAt(page)?.title ?? `Page ${page}`;
  }

  protected onHover(e: PointerEvent): void {
    if (e.pointerType !== 'mouse') return;
    const box = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const f = Math.min(1, Math.max(0, (e.clientX - box.left) / box.width));
    this.hoverPage.set(Math.round(1 + f * (this.n() - 1)));
  }

  protected onScrub(e: Event): void {
    this.scrubPage.set(Number((e.target as HTMLInputElement).value));
  }

  protected onCommit(e: Event): void {
    const page = Number((e.target as HTMLInputElement).value);
    this.scrubPage.set(null);
    this.hoverPage.set(null);
    this.ctrl.goTo(page, { push: true });
  }
}
