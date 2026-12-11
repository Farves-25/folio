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
import { ReaderChrome } from '../services/reader-chrome.service';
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
      (pointerup)="onPointerUp($event)"
      (pointercancel)="tap = null"
    >
      <div #content class="relative" [style.height.px]="geometry().total" [style.width.px]="geometry().contentW">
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
  private readonly content = viewChild.required<ElementRef<HTMLDivElement>>('content');
  private readonly chrome = inject(ReaderChrome);
  /**
   * Two-finger pinch, read from touch events so the browser can be told not to zoom the whole
   * page. The pages are CSS-scaled while the fingers move; the zoom is applied on release.
   */
  private pinch: { dist: number; z0: number; q: { x: number; y: number }; m0: { x: number; y: number }; m: { x: number; y: number }; s: number } | null = null;
  /** Content point (in old layout px) to keep under the fingers after a pinch re-layout. */
  private pinchAnchor: { q: { x: number; y: number }; m: { x: number; y: number }; s: number } | null = null;
  protected tap: { pointerId: number; x: number; y: number; target: EventTarget | null } | null = null;
  private readonly onTouchStart = (e: TouchEvent): void => this.touchStart(e);
  private readonly onTouchMove = (e: TouchEvent): void => this.touchMove(e);
  private readonly onTouchEnd = (e: TouchEvent): void => this.touchEnd(e);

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
      el.addEventListener('touchstart', this.onTouchStart, { passive: false });
      el.addEventListener('touchmove', this.onTouchMove, { passive: false });
      el.addEventListener('touchend', this.onTouchEnd);
      el.addEventListener('touchcancel', this.onTouchEnd);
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
        const anchor = this.pinchAnchor;
        this.pinchAnchor = null;
        if (anchor && lastK && this.restored) {
          this.anchorAfterPinch(anchor, lastK, k);
        } else if (lastK && Math.abs(k - lastK) > 1e-6 && this.restored) {
          const view = this.ctrl.view();
          this.scrollToPage(this.ctrl.page(), view?.scroll.y ?? 0, false);
        }
        lastK = k;
      });
    });
  }

  ngOnDestroy(): void {
    const el = this.stage().nativeElement;
    el.removeEventListener('touchstart', this.onTouchStart);
    el.removeEventListener('touchmove', this.onTouchMove);
    el.removeEventListener('touchend', this.onTouchEnd);
    el.removeEventListener('touchcancel', this.onTouchEnd);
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

  // ─── touch: pinch to zoom, tap beside the pages for the toolbars ─────────

  private touchStart(e: TouchEvent): void {
    if (e.touches.length !== 2) {
      if (this.pinch && e.touches.length < 2) this.endPinch();
      return;
    }
    e.preventDefault();
    const [a, b] = [e.touches[0], e.touches[1]];
    if (!a || !b) return;
    this.tap = null;
    const m0 = { x: (a.clientX + b.clientX) / 2, y: (a.clientY + b.clientY) / 2 };
    const content = this.content().nativeElement;
    const r = content.getBoundingClientRect();
    const q = { x: m0.x - r.left, y: m0.y - r.top };
    content.style.transformOrigin = `${q.x}px ${q.y}px`;
    content.style.willChange = 'transform';
    this.pinch = { dist: Math.max(1, Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY)), z0: this.ctrl.zoomPercent(), q, m0, m: m0, s: 1 };
  }

  private touchMove(e: TouchEvent): void {
    const p = this.pinch;
    if (!p) return;
    e.preventDefault();
    const [a, b] = [e.touches[0], e.touches[1]];
    if (!a || !b) return;
    const zoom = Math.min(8, Math.max(0.25, p.z0 * (Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) / p.dist)));
    p.s = zoom / p.z0;
    p.m = { x: (a.clientX + b.clientX) / 2, y: (a.clientY + b.clientY) / 2 };
    this.content().nativeElement.style.transform = `translate(${p.m.x - p.m0.x}px, ${p.m.y - p.m0.y}px) scale(${p.s})`;
  }

  private touchEnd(e: TouchEvent): void {
    if (this.pinch && e.touches.length < 2) this.endPinch();
  }

  private endPinch(): void {
    const p = this.pinch;
    this.pinch = null;
    if (!p) return;
    const content = this.content().nativeElement;
    if (Math.abs(p.s - 1) < 0.01) {
      content.style.transform = content.style.transformOrigin = content.style.willChange = '';
      return;
    }
    const stage = this.stage().nativeElement.getBoundingClientRect();
    this.pinchAnchor = { q: p.q, m: { x: p.m.x - stage.left, y: p.m.y - stage.top }, s: p.s };
    this.ctrl.setZoom('custom', p.z0 * p.s);
  }

  /** After the pinched zoom is laid out: drop the preview and keep the pinched point under the fingers. */
  private anchorAfterPinch(a: { q: { x: number; y: number }; m: { x: number; y: number }; s: number }, oldK: number, newK: number): void {
    // Old content geometry, before the new zoom: find which page the point was on.
    const g0 = this.geometryFor(oldK);
    let i = 0;
    while (i + 1 < g0.tops.length && (g0.tops[i + 1] ?? 0) <= a.q.y) i++;
    const s = this.session.sizeOf(i + 1);
    const frac = (a.q.y - (g0.tops[i] ?? 0)) / Math.max(1, s.height * oldK);
    const xFromCenter = (a.q.x - g0.contentW / 2) / oldK;
    afterNextRender(
      () => {
        const content = this.content().nativeElement;
        content.style.transform = content.style.transformOrigin = content.style.willChange = '';
        const g = this.geometry();
        const el = this.stage().nativeElement;
        const y = (g.tops[i] ?? 0) + frac * s.height * newK;
        const x = g.contentW / 2 + xFromCenter * newK;
        this.programmatic = true;
        el.scrollTo({ left: x - a.m.x, top: y - a.m.y, behavior: 'instant' });
        this.scrollTop.set(el.scrollTop);
        setTimeout(() => (this.programmatic = false), 50);
        this.onScroll();
      },
      { injector: this.injector },
    );
  }

  /** The page tops and width the layout would have at scale k (the current sizes and stage). */
  private geometryFor(k: number): { tops: number[]; contentW: number } {
    const sizes = this.session.sizes();
    const { w } = this.size();
    const pad = w < 640 ? 8 : 32;
    const tops: number[] = [];
    let y = pad;
    let widest = 0;
    for (const sz of sizes) {
      tops.push(y);
      y += Math.floor(sz.height * k) + GAP;
      widest = Math.max(widest, Math.floor(sz.width * k));
    }
    return { tops, contentW: Math.max(w, widest + 2 * pad) };
  }

  protected onPointerDown(e: PointerEvent): void {
    this.tap = e.pointerType === 'touch' && e.isPrimary ? { pointerId: e.pointerId, x: e.clientX, y: e.clientY, target: e.target } : null;
  }

  /** A finger tap on the desk beside the pages (not on a page) shows or hides the toolbars. */
  protected onPointerUp(e: PointerEvent): void {
    const t = this.tap;
    this.tap = null;
    if (!t || t.pointerId !== e.pointerId || this.pinch) return;
    if (Math.hypot(e.clientX - t.x, e.clientY - t.y) > 10) return;
    if (t.target instanceof Element && t.target.closest('fo-page-view')) return;
    this.chrome.tapToggle();
  }
}
