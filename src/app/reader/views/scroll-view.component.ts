import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  Injector,
  type OnDestroy,
  afterNextRender,
  computed,
  effect,
  inject,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { PageAnnotationsComponent } from '../../annotations/components/page-annotations.component';
import { PT_TO_CSS, ReaderController } from '../reader-controller';
import { ReaderSession } from '../reader-session';
import { PageViewComponent } from './page-view.component';

const GAP = 16;

/**
 * Continuous vertical scrolling. Only pages near the viewport are mounted
 * (virtualised with prefix sums), so 500+ page books scroll smoothly. The
 * reading position is stored as page + offset within the page, which survives
 * zoom and window resizes.
 */
@Component({
  selector: 'fo-scroll-view',
  imports: [PageViewComponent, PageAnnotationsComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'relative block h-full w-full' },
  template: `
    <div
      #stage
      class="absolute inset-0 overflow-auto overscroll-contain"
      tabindex="-1"
      (scroll)="onScroll()"
      (wheel)="onWheel($event)"
      (pointerdown)="onPointerDown($event)"
      (pointermove)="onPointerMove($event)"
      (pointerup)="onPointerUp($event)"
      (pointercancel)="onPointerUp($event)"
    >
      <div class="relative" [style.height.px]="geometry().total" [style.width.px]="geometry().contentW">
        @for (p of mounted(); track p.page) {
          <fo-page-view
            class="absolute shadow-[0_1px_3px_rgb(var(--shadow-rgb)/0.12),0_8px_24px_-12px_rgb(var(--shadow-rgb)/0.35)]"
            [style.left.px]="p.x"
            [style.top.px]="p.y"
            [page]="p.page"
            [width]="p.w"
            [height]="p.h"
            [priority]="p.priority"
          >
            <fo-page-annotations [page]="p.page" [width]="p.w" [height]="p.h" />
          </fo-page-view>
        }
      </div>
    </div>
  `,
})
export class ScrollViewComponent implements OnDestroy {
  private readonly ctrl = inject(ReaderController);
  private readonly session = inject(ReaderSession);
  private readonly injector = inject(Injector);
  private readonly stage = viewChild.required<ElementRef<HTMLDivElement>>('stage');

  private readonly size = signal({ w: 0, h: 0 });
  private readonly scrollTop = signal(0);
  private resizeObserver: ResizeObserver | null = null;
  private restored = false;
  private programmatic = false;
  private raf = 0;
  private pinch = new Map<number, { x: number; y: number }>();
  private pinchStart: { dist: number; zoom: number } | null = null;

  protected readonly geometry = computed(() => {
    const sizes = this.session.sizes();
    const { w, h } = this.size();
    const zoom = this.ctrl.zoom();
    const pad = w < 640 ? 8 : 32;
    const maxPt = Math.max(1, ...sizes.map((s) => s.width));
    const current = this.session.sizeOf(this.ctrl.page());
    let k: number;
    if (zoom.mode === 'custom') k = zoom.scale * PT_TO_CSS;
    else if (zoom.mode === 'fit-page') k = Math.min((w - 2 * pad) / current.width, (h - 2 * pad) / current.height);
    else k = Math.min((w - 2 * pad) / maxPt, 2.4 * PT_TO_CSS);
    k = Math.max(0.05, k);
    const tops: number[] = new Array<number>(sizes.length);
    let y = pad;
    let widest = 0;
    for (let i = 0; i < sizes.length; i++) {
      tops[i] = y;
      const s = sizes[i] ?? current;
      y += Math.floor(s.height * k) + GAP;
      widest = Math.max(widest, Math.floor(s.width * k));
    }
    const contentW = Math.max(w, widest + 2 * pad);
    return { k, tops, total: y - GAP + pad, contentW, pad };
  });

  protected readonly mounted = computed(() => {
    const g = this.geometry();
    const sizes = this.session.sizes();
    const { h } = this.size();
    const top = this.scrollTop();
    if (!sizes.length || h === 0) return [];
    const from = Math.max(0, this.indexAt(top - h * 0.75));
    const to = Math.min(sizes.length - 1, this.indexAt(top + h * 1.75));
    const out = [];
    for (let i = from; i <= to; i++) {
      const s = sizes[i];
      if (!s) continue;
      const pw = Math.floor(s.width * g.k);
      const ph = Math.floor(s.height * g.k);
      const y = g.tops[i] ?? 0;
      const inView = y + ph > top && y < top + h;
      out.push({
        page: i + 1,
        x: Math.round((g.contentW - pw) / 2),
        y,
        w: pw,
        h: ph,
        priority: inView ? 0 : 3 + Math.min(Math.abs(y - top) / Math.max(1, h), 5),
      });
    }
    return out;
  });

  constructor() {
    afterNextRender(() => {
      const el = this.stage().nativeElement;
      this.resizeObserver = new ResizeObserver(([entry]) => {
        if (!entry) return;
        this.size.set({ w: Math.floor(entry.contentRect.width), h: Math.floor(entry.contentRect.height) });
      });
      this.resizeObserver.observe(el);
    });

    effect(() => this.ctrl.effectiveScale.set(this.geometry().k));

    // Restore the reading position once there is a layout, then follow jump requests.
    effect(() => {
      const g = this.geometry();
      const jump = this.ctrl.jump();
      const { h } = this.size();
      if (h === 0 || !g.tops.length) return;
      untracked(() => {
        if (!this.restored) {
          this.restored = true;
          const view = this.ctrl.view();
          this.scrollToPage(this.ctrl.page(), view?.scroll.y ?? 0, false);
          return;
        }
        if (jump) {
          this.ctrl.jump.set(null);
          this.scrollToPage(jump.page, jump.offset ?? 0, jump.smooth);
        }
      });
    });

    // Keep the same spot in view when the zoom (and so every offset) changes.
    let lastK = 0;
    effect(() => {
      const k = this.geometry().k;
      untracked(() => {
        if (lastK && Math.abs(k - lastK) > 1e-6 && this.restored) {
          const view = this.ctrl.view();
          this.scrollToPage(this.ctrl.page(), view?.scroll.y ?? 0, false);
        }
        lastK = k;
      });
    });
  }

  ngOnDestroy(): void {
    this.resizeObserver?.disconnect();
    cancelAnimationFrame(this.raf);
    this.ctrl.scrollVisible.set([]);
  }

  private indexAt(y: number): number {
    const tops = this.geometry().tops;
    let lo = 0;
    let hi = tops.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if ((tops[mid] ?? 0) <= y) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  }

  private scrollToPage(page: number, offset: number, smooth: boolean): void {
    afterNextRender(
      () => {
        const g = this.geometry();
        const i = Math.max(0, Math.min(g.tops.length - 1, page - 1));
        const s = this.session.sizeOf(i + 1);
        const target = (g.tops[i] ?? 0) - g.pad + offset * s.height * g.k;
        this.programmatic = true;
        this.stage().nativeElement.scrollTo({ top: target, behavior: smooth ? 'smooth' : 'instant' });
        this.scrollTop.set(target);
        setTimeout(() => (this.programmatic = false), smooth ? 600 : 50);
      },
      { injector: this.injector },
    );
  }

  protected onScroll(): void {
    if (this.raf) return;
    this.raf = requestAnimationFrame(() => {
      this.raf = 0;
      const el = this.stage().nativeElement;
      const top = el.scrollTop;
      this.scrollTop.set(top);
      const g = this.geometry();
      const probe = top + Math.min(this.size().h * 0.3, 240);
      const i = this.indexAt(probe);
      const s = this.session.sizeOf(i + 1);
      const offset = Math.min(1, Math.max(0, (top + g.pad - (g.tops[i] ?? 0)) / Math.max(1, s.height * g.k)));
      const visible: number[] = [];
      for (let j = this.indexAt(top); j < g.tops.length && (g.tops[j] ?? 0) < top + this.size().h; j++) visible.push(j + 1);
      this.ctrl.scrollVisible.set(visible);
      if (!this.programmatic) this.ctrl.setPageFromScroll(i + 1, offset);
    });
  }

  protected onWheel(e: WheelEvent): void {
    if (!(e.ctrlKey || e.metaKey)) return;
    e.preventDefault();
    this.ctrl.zoomBy(Math.exp(-e.deltaY * (e.deltaMode === 1 ? 0.05 : 0.0022)));
  }

  protected onPointerDown(e: PointerEvent): void {
    if (e.pointerType !== 'touch') return;
    this.pinch.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (this.pinch.size === 2) {
      const [a, b] = [...this.pinch.values()];
      if (a && b) this.pinchStart = { dist: Math.hypot(a.x - b.x, a.y - b.y), zoom: this.ctrl.zoomPercent() };
    }
  }

  protected onPointerMove(e: PointerEvent): void {
    if (!this.pinch.has(e.pointerId)) return;
    this.pinch.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const start = this.pinchStart;
    const [a, b] = [...this.pinch.values()];
    if (!start || !a || !b || start.dist < 10) return;
    this.ctrl.setZoom('custom', Math.min(8, Math.max(0.25, start.zoom * (Math.hypot(a.x - b.x, a.y - b.y) / start.dist))));
  }

  protected onPointerUp(e: PointerEvent): void {
    this.pinch.delete(e.pointerId);
    if (this.pinch.size < 2) this.pinchStart = null;
  }
}
