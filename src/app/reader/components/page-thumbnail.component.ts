import { ChangeDetectionStrategy, Component, ElementRef, type OnDestroy, effect, inject, input, signal, untracked, viewChild } from '@angular/core';
import { ReaderSession } from '../reader-session';
import { BACKGROUND_PRIORITY, RenderCancelled } from '../render/page-renderer';
import { ReaderAppearance } from '../services/reader-appearance.service';

/** Small page preview, rendered lazily at low priority. */
@Component({
  selector: 'fo-page-thumbnail',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: 'relative block overflow-hidden rounded-[3px] bg-white shadow-sm ring-1 ring-black/5',
    '[style.width.px]': 'width()',
    '[style.height.px]': 'height()',
  },
  template: `
    <canvas #canvas class="block h-full w-full" [style.filter]="appearance.filterCss()" aria-hidden="true"></canvas>
    @if (!ready()) {
      <div class="skeleton absolute inset-0" aria-hidden="true"></div>
    }
  `,
})
export class PageThumbnailComponent implements OnDestroy {
  private readonly session = inject(ReaderSession);
  protected readonly appearance = inject(ReaderAppearance);
  readonly page = input.required<number>();
  readonly width = input(112);
  readonly height = input(150);
  readonly priority = input(BACKGROUND_PRIORITY);
  protected readonly ready = signal(false);
  private readonly canvas = viewChild.required<ElementRef<HTMLCanvasElement>>('canvas');

  constructor() {
    effect((onCleanup) => {
      const renderer = this.session.renderer();
      const page = this.page();
      const px = Math.round(this.width() * Math.min(2, window.devicePixelRatio || 1));
      const dark = this.appearance.dark();
      if (!renderer) return;
      let cancelled = false;
      onCleanup(() => (cancelled = true));
      let retry: ReturnType<typeof setTimeout> | null = null;
      onCleanup(() => retry !== null && clearTimeout(retry));
      const load = (attempt: number): void => {
        renderer
          .request(page, px, dark, this.priority())
          .then((r) => {
            if (cancelled) return;
            const c = this.canvas().nativeElement;
            c.width = r.canvas.width;
            c.height = r.canvas.height;
            c.getContext('2d')?.drawImage(r.canvas, 0, 0);
            this.ready.set(true);
          })
          .catch((e: unknown) => {
            // A cancelled render (e.g. the main view cleared the queue) is retried while the
            // thumbnail is still on screen, so it never stays an empty placeholder.
            if (!cancelled && e instanceof RenderCancelled && attempt < 5) retry = setTimeout(() => load(attempt + 1), 300 * (attempt + 1));
          });
      };
      untracked(() => {
        this.ready.set(false);
        load(0);
      });
    });
  }

  ngOnDestroy(): void {
    const c = this.canvas().nativeElement;
    c.width = c.height = 0;
  }
}
