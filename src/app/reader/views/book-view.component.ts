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
  input,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { SettingsStore } from '../../core/store/slices/settings.store';
import { AppStore } from '../../core/store/app-store';
import type { Vec2 } from '../curl/curl-geometry';
import {
  PageCurlRenderer,
  type Rect,
  type TextureSlot,
  type TextureSource,
} from '../curl/page-curl-renderer';
import { PageTurn, type TurnSpec, easeInOut, easeOut } from '../curl/page-turn';
import { PageTurnSound } from '../curl/page-turn-sound';
import { PT_TO_CSS, ReaderController, type TurnDirection } from '../reader-controller';
import { ReaderSession } from '../reader-session';
import { ReaderAppearance } from '../services/reader-appearance.service';
import { nextPage, prevPage, spreadPages } from '../util/spreads';
import { PageViewComponent, pagePixelWidth } from './page-view.component';
import { ReaderChrome } from '../services/reader-chrome.service';
import { PageAnnotationsComponent } from '../../annotations/components/page-annotations.component';
import { AnnotationService } from '../../annotations/annotation.service';
import { annotationPainter } from '../../annotations/paint';

interface Slot {
  readonly page: number;
  readonly side: 'left' | 'right';
  /** Slot position inside the book (CSS px). */
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  /** The page itself, fitted inside the slot (pages of odd sizes are letter-boxed). */
  readonly pw: number;
  readonly ph: number;
}

interface BookLayout {
  readonly spread: boolean;
  readonly k: number;
  readonly slotW: number;
  readonly slotH: number;
  readonly contentW: number;
  readonly contentH: number;
  readonly bookX: number;
  readonly bookY: number;
  readonly bookW: number;
  readonly fits: boolean;
  readonly slots: readonly Slot[];
  readonly thickL: number;
  readonly thickR: number;
  readonly spineX: number;
}

const BASE_DURATION = { high: 820, balanced: 700, low: 560 } as const;

/**
 * Paged reading: a two-page spread (or one page) with the WebGL page curl.
 * Static pages are DOM (crisp canvases + selectable text). When a turn
 * starts, a WebGL canvas over the stage takes over drawing — its first frame
 * is pixel-identical to the DOM — and hands back once the sheet has landed.
 */
@Component({
  selector: 'fo-book-view',
  imports: [PageViewComponent, PageAnnotationsComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'relative block h-full w-full overflow-hidden' },
  template: `
    <div
      #stage
      class="book-stage absolute inset-0"
      [class.overflow-auto]="!layout().fits"
      [class.overflow-hidden]="layout().fits"
      [style.cursor]="cursor()"
      style="touch-action: none"
      tabindex="-1"
      (pointerdown)="onPointerDown($event)"
      (pointermove)="onPointerMove($event)"
      (pointerup)="onPointerUp($event)"
      (pointercancel)="onPointerCancel($event)"
      (pointerleave)="onPointerLeave($event)"
      (wheel)="onWheel($event)"
      (scroll)="onScroll()"
    >
      <div
        class="relative"
        [style.width.px]="layout().contentW"
        [style.height.px]="layout().contentH"
      >
        <div
          #bookEl
          class="book absolute"
          [style.left.px]="layout().bookX"
          [style.top.px]="layout().bookY"
          [style.width.px]="layout().bookW"
          [style.height.px]="layout().slotH"
        >
          @if (layout().thickL > 0.5) {
            <div
              class="page-edges left"
              [style.width.px]="layout().thickL"
              [style.left.px]="(layout().slots[0]?.x ?? 0) - layout().thickL"
            ></div>
          }
          @if (layout().thickR > 0.5) {
            <div
              class="page-edges right"
              [style.width.px]="layout().thickR"
              [style.left.px]="rightEdgeX()"
            ></div>
          }
          @for (slot of layout().slots; track slot.page) {
            <div
              class="book-slot absolute"
              [style.left.px]="slot.x"
              [style.top.px]="slot.y"
              [style.width.px]="slot.w"
              [style.height.px]="slot.h"
              [style.visibility]="turning() ? 'hidden' : null"
            >
              <fo-page-view
                class="absolute"
                [style.left.px]="(slot.w - slot.pw) / 2"
                [style.top.px]="(slot.h - slot.ph) / 2"
                [page]="slot.page"
                [width]="slot.pw"
                [height]="slot.ph"
                [spine]="layout().spread ? (slot.side === 'left' ? 'right' : 'left') : 'left'"
                [spineStrength]="layout().spread ? 1 : 0.45"
                [textLayer]="!turning()"
                [priority]="0"
              >
                <fo-page-annotations [page]="slot.page" [width]="slot.pw" [height]="slot.ph" />
              </fo-page-view>
            </div>
          }
        </div>
      </div>
    </div>
    <canvas
      #curl
      class="pointer-events-none absolute top-0 left-0"
      style="visibility: hidden"
      aria-hidden="true"
    ></canvas>
  `,
})
export class BookViewComponent implements OnDestroy {
  private readonly ctrl = inject(ReaderController);
  private readonly chrome = inject(ReaderChrome);
  private readonly session = inject(ReaderSession);
  private readonly appearance = inject(ReaderAppearance);
  private readonly settings = inject(SettingsStore);
  private readonly store = inject(AppStore);
  private readonly annotations = inject(AnnotationService);
  private readonly injector = inject(Injector);

  /** false = "single page, no animation" fast mode. */
  readonly animated = input(true);

  private readonly stage = viewChild.required<ElementRef<HTMLDivElement>>('stage');
  private readonly curlCanvas = viewChild.required<ElementRef<HTMLCanvasElement>>('curl');
  private readonly bookEl = viewChild<ElementRef<HTMLDivElement>>('bookEl');

  protected readonly stageSize = signal({ w: 0, h: 0 });
  protected readonly turning = signal(false);
  protected readonly cursor = signal<string | null>(null);

  private renderer: PageCurlRenderer | null = null;
  private turn: PageTurn | null = null;
  private raf = 0;
  private resizeObserver: ResizeObserver | null = null;
  private readonly sound = new PageTurnSound();
  private drag: {
    pointerId: number;
    origin: Vec2;
    startTarget: Vec2;
    gain: number;
    moved: boolean;
    lastProgress: number;
    lastTime: number;
    velocity: number;
    fromClickZone: boolean;
  } | null = null;
  private swipe: { pointerId: number; x: number; y: number } | null = null;
  /** Where the current touch began, to tell a tap from a drag. */
  private touchStart: { pointerId: number; x: number; y: number; target: EventTarget | null } | null = null;
  private pan: { pointerId: number; x: number; y: number; left: number; top: number; vx: number; vy: number; t: number; over: number; overY: number; t0: number } | null = null;
  /** Live pinch: the book is CSS-scaled while fingers move; the real zoom is applied on release. */
  private livePinch: { z0: number; m0: { x: number; y: number }; q: { x: number; y: number }; s: number; m: { x: number; y: number } } | null = null;
  private glide = 0;
  /** Where a page flipped while zoomed in should open (fractions of the scroll range). */
  private flipScroll: { x: number; y: number } | null = null;
  /** The running settle animation, so a stalled one (no animation frames) can be finished by hand. */
  private settling: { finish: () => void; deadline: number } | null = null;
  private pinch = new Map<number, { x: number; y: number }>();
  private pinchStart: { dist: number; zoom: number } | null = null;
  private wheelAccum = 0;
  private wheelLockUntil = 0;
  private scrollRestored = false;
  private lastFadeKey = '';
  /** Set when a curl lands, so the new spread appears without a cross-fade. */
  private curlCommitted = false;

  // ─── layout ─────────────────────────────────────────────────────────────

  private readonly spreadOn = computed(() => {
    if (!this.animated()) return false;
    const pref = this.ctrl.layoutPref();
    if (pref !== 'auto') return pref === 'spread';
    const { w, h } = this.stageSize();
    return w >= 860 && w > h * 1.08;
  });

  protected readonly pages = computed(() =>
    spreadPages(this.ctrl.page(), this.session.numPages() || 1, this.spreadOn()),
  );

  protected readonly layout = computed<BookLayout>(() => {
    const { w: stageW, h: stageH } = this.stageSize();
    const spread = this.spreadOn();
    const { left, right } = this.pages();
    const cols = spread ? 2 : 1;
    const ref = [left, right]
      .filter((p): p is number => p !== null)
      .map((p) => this.session.sizeOf(p));
    const ptW = Math.max(...ref.map((s) => s.width), 1);
    const ptH = Math.max(...ref.map((s) => s.height), 1);
    const narrow = stageW < 640;
    const padX = narrow ? 10 : 36;
    const padY = narrow ? 10 : 28;
    const edges = 20;
    const zoom = this.ctrl.zoom();
    const fitPage = Math.min((stageW - 2 * padX - edges) / (cols * ptW), (stageH - 2 * padY) / ptH);
    const fitWidth = (stageW - 2 * padX - edges) / (cols * ptW);
    const k = Math.max(
      0.05,
      zoom.mode === 'fit-page'
        ? fitPage
        : zoom.mode === 'fit-width'
          ? fitWidth
          : zoom.scale * PT_TO_CSS,
    );
    const slotW = Math.floor(ptW * k);
    const slotH = Math.floor(ptH * k);
    const bookW = cols * slotW;
    const contentW = Math.max(stageW, bookW + 2 * padX + edges);
    const contentH = Math.max(stageH, slotH + 2 * padY);
    const bookX = Math.round((contentW - bookW) / 2);
    const bookY = Math.round((contentH - slotH) / 2);
    const fits = contentW <= stageW + 1 && contentH <= stageH + 1;
    const slots: Slot[] = [];
    const place = (page: number | null, side: 'left' | 'right', x: number): void => {
      if (page === null) return;
      const s = this.session.sizeOf(page);
      const fit = Math.min(slotW / (s.width * k), slotH / (s.height * k), 1);
      slots.push({
        page,
        side,
        x,
        y: 0,
        w: slotW,
        h: slotH,
        pw: Math.floor(s.width * k * fit),
        ph: Math.floor(s.height * k * fit),
      });
    };
    if (spread) {
      place(left, 'left', 0);
      place(right, 'right', slotW);
    } else {
      place(right, 'right', 0);
    }
    const n = this.session.numPages() || 1;
    const before = (left ?? right ?? 1) - 1;
    const after = n - (right ?? left ?? n);
    const tMax = Math.min(10, Math.max(3, slotW * 0.02));
    return {
      spread,
      k,
      slotW,
      slotH,
      contentW,
      contentH,
      bookX,
      bookY,
      bookW,
      fits,
      slots,
      thickL: spread && left !== null ? 1 + tMax * Math.sqrt(before / n) : 0,
      thickR: right !== null || !spread ? 1 + tMax * Math.sqrt(Math.max(0, after) / n) : 0,
      spineX: bookX + (spread ? slotW : 0),
    };
  });

  protected rightEdgeX(): number {
    const l = this.layout();
    const last = l.slots[l.slots.length - 1];
    return last ? last.x + last.w : l.bookW;
  }

  /** Identity of the visible spread, to cross-fade changes that happen without a curl. */
  protected readonly fadeKey = computed(() => {
    const p = this.pages();
    return `${p.left ?? 0}-${p.right ?? 0}`;
  });

  private readonly curlEnabled = computed(
    () =>
      this.animated() &&
      !this.ctrl.reducedMotion() &&
      this.layout().fits &&
      this.session.status() === 'ready' &&
      this.ctrl.mode() === 'book',
  );

  /** Lifts and cancels that happen outside the stage still end what they started there. */
  private readonly onWindowUp = (e: PointerEvent): void => {
    const stage = this.stage().nativeElement;
    if (e.target instanceof Node && stage.contains(e.target)) return; // the stage handles its own
    if (e.type === 'pointercancel') this.onPointerCancel(e);
    else this.onPointerUp(e);
  };

  constructor() {
    window.addEventListener('pointerup', this.onWindowUp);
    window.addEventListener('pointercancel', this.onWindowUp);
    afterNextRender(() => {
      const stage = this.stage().nativeElement;
      this.resizeObserver = new ResizeObserver(([entry]) => {
        if (!entry) return;
        const { width, height } = entry.contentRect;
        this.stageSize.set({ w: Math.floor(width), h: Math.floor(height) });
      });
      this.resizeObserver.observe(stage);
      this.renderer = new PageCurlRenderer(
        this.curlCanvas().nativeElement,
        this.settings.reading().curlQuality,
      );
    });

    const unregister = this.ctrl.registerTurner({ turn: (d) => this.autoTurn(d) });
    this.cleanup.push(unregister);

    effect(() => {
      this.ctrl.spread.set(this.spreadOn());
      this.ctrl.effectiveScale.set(this.layout().k);
    });

    effect(() => this.renderer?.setQuality(this.settings.reading().curlQuality));

    // Cross-fade jumps (and every turn when the curl is off).
    effect(() => {
      const key = this.fadeKey();
      untracked(() => {
        if (this.curlCommitted) this.curlCommitted = false;
        else if (this.lastFadeKey && key !== this.lastFadeKey) {
          // Jumps, and every turn when the curl is off (reduced motion), cross-fade.
          afterNextRender(
            () =>
              this.bookEl()?.nativeElement.animate([{ opacity: 0.2 }, { opacity: 1 }], {
                duration: 240,
                easing: 'ease-out',
              }),
            {
              injector: this.injector,
            },
          );
        }
        this.lastFadeKey = key;
      });
    });

    // Prefetch the neighbouring spreads at display resolution so turns start instantly.
    effect(() => {
      const renderer = this.session.renderer();
      const l = this.layout();
      const dark = this.appearance.dark();
      const page = this.ctrl.page();
      const n = this.session.numPages();
      if (!renderer || !n || l.slotW < 8) return;
      untracked(() => {
        const around: number[] = [];
        const spread = l.spread;
        const nx = nextPage(page, n, spread);
        const pv = prevPage(page, n, spread);
        for (const p of [nx, pv]) {
          if (p === null) continue;
          const s = spreadPages(p, n, spread);
          for (const q of [s.left, s.right]) if (q !== null) around.push(q);
        }
        for (const q of around) {
          const { pw, ph } = this.fitted(q);
          void renderer.request(q, pagePixelWidth(pw, ph), dark, 5).catch(() => undefined);
        }
        renderer.prune((p) => Math.abs(p - page) <= 6);
      });
    });

    // Scroll position restore/persist when zoomed in.
    effect(() => {
      const l = this.layout();
      const jump = this.ctrl.jump();
      untracked(() => {
        if (l.fits) {
          this.scrollRestored = false;
          return;
        }
        if (!this.scrollRestored || jump) {
          const view = this.ctrl.view();
          afterNextRender(
            () => {
              const el = this.stage().nativeElement;
              const sx = view?.scroll.x ?? 0;
              const sy = view?.scroll.y ?? 0;
              const flip = this.flipScroll;
              this.flipScroll = null;
              el.scrollLeft = (flip ? flip.x : sx) * (el.scrollWidth - el.clientWidth);
              el.scrollTop = flip ? flip.y * (el.scrollHeight - el.clientHeight) : this.scrollRestored ? 0 : sy * (el.scrollHeight - el.clientHeight);
              this.scrollRestored = true;
            },
            { injector: this.injector },
          );
        }
      });
    });
  }

  private readonly cleanup: (() => void)[] = [];

  ngOnDestroy(): void {
    window.removeEventListener('pointerup', this.onWindowUp);
    window.removeEventListener('pointercancel', this.onWindowUp);
    cancelAnimationFrame(this.glide);
    cancelAnimationFrame(this.raf);
    this.resizeObserver?.disconnect();
    this.renderer?.dispose();
    this.sound.dispose();
    for (const fn of this.cleanup) fn();
  }

  // ─── turn construction ────────────────────────────────────────────────────

  private fitted(page: number): { pw: number; ph: number } {
    const l = this.layout();
    const s = this.session.sizeOf(page);
    const fit = Math.min(l.slotW / (s.width * l.k), l.slotH / (s.height * l.k), 1);
    return { pw: Math.floor(s.width * l.k * fit), ph: Math.floor(s.height * l.k * fit) };
  }

  private canTurn(direction: TurnDirection): boolean {
    const n = this.session.numPages();
    const spread = this.layout().spread;
    return (
      (direction === 'next'
        ? nextPage(this.ctrl.page(), n, spread)
        : prevPage(this.ctrl.page(), n, spread)) !== null
    );
  }

  private buildSpec(direction: TurnDirection, grabY: number): TurnSpec | null {
    const l = this.layout();
    const n = this.session.numPages();
    const page = this.ctrl.page();
    const { left, right } = this.pages();
    const top = l.bookY;
    const W = l.slotW;
    const H = l.slotH;
    const gy = Math.min(H, Math.max(0, grabY));
    const grab = { x: W, y: gy };
    const mirrored = { x: -W, y: gy };
    const leftRect: Rect = { x: l.bookX, y: top, w: W, h: H };
    const rightRect: Rect = { x: l.bookX + W, y: top, w: W, h: H };
    if (l.spread) {
      if (direction === 'next') {
        const target = nextPage(page, n, true);
        if (target === null || right === null) return null;
        const to = spreadPages(target, n, true);
        return {
          direction,
          dir: 1,
          spineX: l.spineX,
          top,
          pageW: W,
          pageH: H,
          backMode: 'page',
          clipAtSpine: false,
          spineStrength: 1,
          underRect: to.right !== null ? rightRect : null,
          oppositeRect: left !== null ? leftRect : null,
          pages: { front: right, back: to.left, under: to.right, opposite: left },
          grab,
          rest: grab,
          done: mirrored,
          targetPage: target,
        };
      }
      const target = prevPage(page, n, true);
      if (target === null || left === null) return null;
      const to = spreadPages(target, n, true);
      return {
        direction,
        dir: -1,
        spineX: l.spineX,
        top,
        pageW: W,
        pageH: H,
        backMode: 'page',
        clipAtSpine: false,
        spineStrength: 1,
        underRect: to.left !== null ? leftRect : null,
        oppositeRect: right !== null ? rightRect : null,
        pages: { front: left, back: to.right, under: to.left, opposite: right },
        grab,
        rest: grab,
        done: mirrored,
        targetPage: target,
      };
    }
    // Single page: the sheet hinges on the page's left edge and leaves (or returns) over it.
    const slotRect: Rect = { x: l.bookX, y: top, w: W, h: H };
    if (direction === 'next') {
      if (page >= n) return null;
      return {
        direction,
        dir: 1,
        spineX: l.bookX,
        top,
        pageW: W,
        pageH: H,
        backMode: 'paper',
        clipAtSpine: true,
        spineStrength: 0.45,
        underRect: slotRect,
        oppositeRect: null,
        pages: { front: page, back: null, under: page + 1, opposite: null },
        grab,
        rest: grab,
        done: mirrored,
        targetPage: page + 1,
      };
    }
    if (page <= 1) return null;
    return {
      direction,
      dir: 1,
      spineX: l.bookX,
      top,
      pageW: W,
      pageH: H,
      backMode: 'paper',
      clipAtSpine: true,
      spineStrength: 0.45,
      underRect: slotRect,
      oppositeRect: null,
      pages: { front: page - 1, back: null, under: page, opposite: null },
      grab,
      rest: mirrored,
      done: grab,
      targetPage: page - 1,
    };
  }

  /** A page image sized to the slot (letter-boxed when the page has another shape). */
  private textureFor(page: number | null): TextureSource | null {
    const renderer = this.session.renderer();
    if (page === null || !renderer) return null;
    const l = this.layout();
    const { pw, ph } = this.fitted(page);
    const dark = this.appearance.dark();
    const px = pagePixelWidth(pw, ph);
    const r = renderer.peek(page, px, dark) ?? renderer.peekNear(page, px, dark);
    if (!r) {
      void renderer
        .request(page, px, dark, 1)
        .then(() => this.onLateTexture(page))
        .catch(() => undefined);
      return null;
    }
    if (Math.abs(pw - l.slotW) < 2 && Math.abs(ph - l.slotH) < 2)
      return withAnnotations(r.canvas, this.annotationPainter(page, r.canvas));
    // Letter-box into a slot-shaped image so the texture matches the DOM.
    const scale = r.canvas.width / pw;
    const c = document.createElement('canvas');
    c.width = Math.round(l.slotW * scale);
    c.height = Math.round(l.slotH * scale);
    const ctx = c.getContext('2d');
    if (!ctx) return r.canvas;
    ctx.fillStyle = this.appearance.dark() ? '#24221f' : '#ffffff';
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.drawImage(
      r.canvas,
      Math.round(((l.slotW - pw) / 2) * scale),
      Math.round(((l.slotH - ph) / 2) * scale),
    );
    return withAnnotations(c, this.annotationPainter(page, c));
  }

  /** Paints the page's annotations into its curl texture, so they turn with the paper. */
  private annotationPainter(
    page: number,
    target: HTMLCanvasElement,
  ): ((ctx: CanvasRenderingContext2D) => void) | null {
    const size = this.session.sizeOf(page);
    const painter = annotationPainter(this.annotations.forPage(this.ctrl.bookId(), page), size.transform, size.width, this.appearance.dark());
    if (!painter) return null;
    const { pw, ph } = this.fitted(page);
    const l = this.layout();
    const scale = target.width / l.slotW;
    return (ctx) => {
      ctx.save();
      ctx.translate(((l.slotW - pw) / 2) * scale, ((l.slotH - ph) / 2) * scale);
      painter(ctx, pw * scale, ph * scale);
      ctx.restore();
    };
  }

  private onLateTexture(page: number): void {
    const t = this.turn;
    if (!t || !this.renderer) return;
    const slots: TextureSlot[] = [];
    if (t.spec.pages.front === page) slots.push('front');
    if (t.spec.pages.back === page) slots.push('back');
    if (t.spec.pages.under === page) slots.push('under');
    if (t.spec.pages.opposite === page) slots.push('opposite');
    if (!slots.length) return;
    const tex = this.textureFor(page);
    for (const s of slots) this.renderer.setTexture(s, tex);
    this.renderer.redraw();
  }

  /** Create the turn, upload textures and show the WebGL layer (first frame == DOM). */
  private begin(direction: TurnDirection, grabY: number): PageTurn | null {
    const r = this.renderer;
    if (!r || !r.ready || !this.curlEnabled()) return null;
    const spec = this.buildSpec(direction, grabY);
    if (!spec) return null;
    const { w, h } = this.stageSize();
    r.resize(w, h);
    r.setColors({ transform: this.appearance.transform(), paper: this.appearance.paperRgb() });
    r.setTexture('front', this.textureFor(spec.pages.front));
    r.setTexture('back', this.textureFor(spec.pages.back));
    r.setTexture('under', this.textureFor(spec.pages.under));
    r.setTexture('opposite', this.textureFor(spec.pages.opposite));
    const turn = new PageTurn(spec);
    this.turn = turn;
    r.render(turn.frame());
    this.curlCanvas().nativeElement.style.visibility = 'visible';
    this.turning.set(true);
    return turn;
  }

  /** Remove the WebGL layer once the DOM shows the same thing again. */
  private end(): void {
    this.settling = null;
    cancelAnimationFrame(this.raf);
    this.raf = 0;
    this.turn = null;
    this.turning.set(false);
    afterNextRender(
      () => {
        if (this.turn) return;
        this.curlCanvas().nativeElement.style.visibility = 'hidden';
        this.renderer?.clearTextures();
      },
      { injector: this.injector },
    );
  }

  private loop = (now: number): void => {
    const t = this.turn;
    if (!t) return;
    const moving = t.tick(now);
    if (this.turn === t) this.renderer?.render(t.frame());
    this.raf = moving && this.turn === t ? requestAnimationFrame(this.loop) : 0;
  };

  private kick(): void {
    if (!this.raf) this.raf = requestAnimationFrame(this.loop);
  }

  /** Animate the active turn to completion (or back to rest). */
  private settle(complete: boolean, opts: { arc?: boolean } = {}): void {
    const t = this.turn;
    if (!t) return;
    t.phase = 'auto';
    const to = complete ? t.spec.done : t.spec.rest;
    const remaining = Math.abs(t.progress(to) - t.progress());
    const base = BASE_DURATION[this.settings.reading().curlQuality];
    const duration = Math.max(140, base * Math.min(1, remaining) * (opts.arc ? 1 : 0.8));
    const lift = opts.arc
      ? t.spec.pageH * 0.14 * (t.spec.grab.y > t.spec.pageH / 2 ? 1 : -1) * Math.min(1, remaining)
      : 0;
    if (complete) this.playSound(duration);
    const finish = (): void => {
      if (this.turn !== t) return;
      this.settling = null;
      if (complete) {
        this.curlCommitted = true;
        this.ctrl.goTo(t.spec.targetPage);
      }
      this.end();
    };
    this.settling = { finish, deadline: performance.now() + duration + 600 };
    t.animateTo(to, { duration, lift, ease: opts.arc ? easeInOut : easeOut, onDone: finish });
    this.kick();
  }

  private playSound(duration: number): void {
    const r = this.settings.reading();
    if (r.pageTurnSound) this.sound.play(r.soundVolume, Math.min(560, duration * 0.75));
  }

  /** Keyboard, buttons, wheel: a full animated turn from the bottom corner. */
  private autoTurn(direction: TurnDirection): boolean {
    if (this.turn) {
      // A turn is already in flight: land it now, then start the next one.
      if (this.turn.animating) this.turn.finishNow();
      else if (this.turn.phase !== 'peek') return true;
      else {
        this.end();
      }
    }
    if (!this.canTurn(direction)) return true;
    const turn = this.begin(direction, this.layout().slotH);
    if (!turn) return false;
    this.settle(true, { arc: true });
    return true;
  }

  // ─── pointer input ────────────────────────────────────────────────────────

  private stagePoint(e: PointerEvent | WheelEvent): Vec2 {
    const box = this.stage().nativeElement.getBoundingClientRect();
    return { x: e.clientX - box.left, y: e.clientY - box.top };
  }

  /** Which turn a point in the outer-edge zones would start, and where it grabs the page. */
  private edgeHit(p: Vec2): { direction: TurnDirection; grabY: number; corner: boolean } | null {
    const l = this.layout();
    if (!l.fits) return null;
    const zone = Math.min(84, Math.max(30, l.slotW * 0.09));
    const top = l.bookY;
    if (p.y < top - 12 || p.y > top + l.slotH + 12) return null;
    const ly = p.y - top;
    const corner = ly < l.slotH * 0.16 || ly > l.slotH * 0.84;
    const grabY = corner ? (ly < l.slotH / 2 ? 0 : l.slotH) : ly;
    const leftEdge = l.bookX;
    const rightEdge = l.bookX + l.bookW;
    const hasRight = l.spread ? this.pages().right !== null : true;
    const hasLeft = l.spread ? this.pages().left !== null : true;
    if (hasRight && p.x >= rightEdge - zone && p.x <= rightEdge + 16 && this.canTurn('next'))
      return { direction: 'next', grabY, corner };
    if (hasLeft && p.x >= leftEdge - 16 && p.x <= leftEdge + zone && this.canTurn('prev'))
      return { direction: 'prev', grabY, corner };
    return null;
  }

  protected onPointerDown(e: PointerEvent): void {
    if (e.pointerType === 'touch') {
      // The first finger of a new gesture: forget fingers whose lift we never saw
      // (lifted outside the stage), or every later touch would look like a pinch.
      if (e.isPrimary && this.pinch.size) {
        if (this.livePinch) this.endPinch();
        this.pinch.clear();
        this.pinchStart = null;
      }
      this.pinch.set(e.pointerId, { x: e.clientX, y: e.clientY });
      this.touchStart = e.isPrimary ? { pointerId: e.pointerId, x: e.clientX, y: e.clientY, target: e.target } : null;
      if (this.pinch.size === 2) {
        this.touchStart = null;
        this.startPinch();
        this.cancelInteraction();
        return;
      }
    }
    // A turn animation that should long have ended (frames were throttled or lost): land it now
    // rather than ignoring input forever.
    if (this.settling && performance.now() > this.settling.deadline) this.settling.finish();
    if (e.button !== 0 || (this.turn && this.turn.phase === 'auto')) return;
    const p = this.stagePoint(e);
    const stage = this.stage().nativeElement;

    if (!this.layout().fits) {
      // Zoomed in: drag to pan. Mouse drags on text select it instead; a finger always pans
      // (long-press still selects text).
      const onText = e.target instanceof HTMLElement && !!e.target.closest('.textLayer span, .annot-interactive');
      if ((e.pointerType === 'mouse' && !onText) || e.pointerType === 'touch') {
        cancelAnimationFrame(this.glide);
        this.pan = {
          pointerId: e.pointerId,
          x: e.clientX,
          y: e.clientY,
          left: stage.scrollLeft,
          top: stage.scrollTop,
          vx: 0,
          vy: 0,
          t: performance.now(),
          over: 0,
          overY: 0,
          t0: performance.now(),
        };
        stage.setPointerCapture(e.pointerId);
        e.preventDefault();
      }
      return;
    }

    const hit = this.edgeHit(p);
    if (hit) {
      let turn = this.turn;
      if (!turn || turn.spec.direction !== hit.direction) {
        if (turn) this.end();
        turn = this.begin(hit.direction, hit.grabY);
      }
      if (!turn) {
        // No curl: a finger can still swipe (it falls back to a plain turn); a click turns.
        if (e.pointerType === 'mouse') {
          if (hit.direction === 'next') this.ctrl.next();
          else this.ctrl.prev();
        } else this.swipe = { pointerId: e.pointerId, x: p.x, y: p.y };
        return;
      }
      e.preventDefault();
      stage.setPointerCapture(e.pointerId);
      this.startDrag(turn, e, p, false);
      return;
    }
    if (e.pointerType === 'touch' || e.pointerType === 'pen') {
      this.swipe = { pointerId: e.pointerId, x: p.x, y: p.y };
    }
  }

  private startDrag(turn: PageTurn, e: PointerEvent, p: Vec2, fromSwipe: boolean): void {
    turn.phase = 'drag';
    const local = turn.toLocal(p.x, p.y);
    const singlePrev = turn.spec.backMode === 'paper' && turn.spec.direction === 'prev';
    this.drag = {
      pointerId: e.pointerId,
      origin: local,
      startTarget: turn.target,
      gain: singlePrev ? 2 : fromSwipe ? 1.25 : 1,
      moved: fromSwipe,
      lastProgress: turn.progress(),
      lastTime: performance.now(),
      velocity: 0,
      fromClickZone: !fromSwipe,
    };
  }

  protected onPointerMove(e: PointerEvent): void {
    if (this.pinch.has(e.pointerId)) {
      this.pinch.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (this.pinchStart) {
        this.updatePinch();
        return;
      }
    }
    const p = this.stagePoint(e);
    if (this.pan && e.pointerId === this.pan.pointerId) {
      const el = this.stage().nativeElement;
      const pan = this.pan;
      const prevL = el.scrollLeft;
      const prevT = el.scrollTop;
      const wantL = pan.left - (e.clientX - pan.x);
      const wantT = pan.top - (e.clientY - pan.y);
      el.scrollLeft = wantL;
      el.scrollTop = wantT;
      // Dragging on past the left/right edge: the page stretches after the finger, and letting
      // go far enough turns it (zoomed pages can still be flipped).
      const maxL = el.scrollWidth - el.clientWidth;
      pan.over = wantL < 0 ? wantL : wantL > maxL ? wantL - maxL : 0;
      const maxT = el.scrollHeight - el.clientHeight;
      pan.overY = wantT < 0 ? wantT : wantT > maxT ? wantT - maxT : 0;
      const book = this.bookEl()?.nativeElement;
      if (book && e.pointerType !== 'mouse') {
        book.style.transition = '';
        book.style.transform = pan.over ? `translateX(${-Math.sign(pan.over) * Math.min(120, Math.abs(pan.over) * 0.45)}px)` : '';
      }
      const now = performance.now();
      const dt = Math.max(1, now - pan.t);
      pan.vx = pan.vx * 0.5 + ((el.scrollLeft - prevL) / dt) * 0.5;
      pan.vy = pan.vy * 0.5 + ((el.scrollTop - prevT) / dt) * 0.5;
      pan.t = now;
      return;
    }
    const drag = this.drag;
    const turn = this.turn;
    if (drag && turn && e.pointerId === drag.pointerId) {
      const local = turn.toLocal(p.x, p.y);
      const dx = (local.x - drag.origin.x) * drag.gain;
      const dy = (local.y - drag.origin.y) * drag.gain;
      if (!drag.moved && Math.hypot(dx, dy) < 5) return;
      drag.moved = true;
      turn.setTarget({ x: drag.startTarget.x + dx, y: drag.startTarget.y + dy });
      const now = performance.now();
      const prog = turn.progress();
      const dt = Math.max(1, now - drag.lastTime);
      drag.velocity = drag.velocity * 0.6 + ((prog - drag.lastProgress) / dt) * 0.4;
      drag.lastProgress = prog;
      drag.lastTime = now;
      this.renderer?.render(turn.frame());
      return;
    }
    if (this.swipe && e.pointerId === this.swipe.pointerId) {
      const dx = p.x - this.swipe.x;
      const dy = p.y - this.swipe.y;
      if (Math.abs(dx) > 14 && Math.abs(dx) > Math.abs(dy) * 1.3) {
        const direction: TurnDirection = dx < 0 ? 'next' : 'prev';
        const startPoint = { x: this.swipe.x, y: this.swipe.y };
        this.swipe = null;
        if (!this.canTurn(direction)) return;
        const l = this.layout();
        const turn = this.begin(direction, startPoint.y - l.bookY);
        if (!turn) {
          // No curl available (WebGL off, not ready or lost): still turn the page.
          if (direction === 'next') this.ctrl.next();
          else this.ctrl.prev();
          return;
        }
        this.stage().nativeElement.setPointerCapture(e.pointerId);
        this.startDrag(turn, e, startPoint, true);
        this.onPointerMove(e);
      } else if (Math.abs(dy) > 24) {
        this.swipe = null;
      }
      return;
    }
    if (e.pointerType === 'mouse' && !e.buttons) this.hover(p);
  }

  /** Mouse near a corner: the corner lifts a little and follows the cursor. */
  private hover(p: Vec2): void {
    const hit = this.edgeHit(p);
    this.cursor.set(hit ? 'grab' : null);
    const turn = this.turn;
    if (!hit?.corner || !this.curlEnabled()) {
      if (turn?.phase === 'peek') this.unpeek();
      return;
    }
    let t = turn;
    if (!t || t.spec.direction !== hit.direction || Math.abs(t.spec.grab.y - hit.grabY) > 1) {
      if (t) {
        if (t.phase !== 'peek') return;
        this.end();
      }
      t = this.begin(hit.direction, hit.grabY);
      if (!t) return;
    }
    if (t.phase !== 'peek') return;
    const local = t.toLocal(p.x, p.y);
    const rest = t.spec.rest;
    let vx = (local.x - rest.x) * 0.5;
    let vy = (local.y - rest.y) * 0.5;
    const len = Math.hypot(vx, vy);
    const max = t.spec.pageW * 0.11;
    const min = 14;
    if (len > max) {
      vx = (vx / len) * max;
      vy = (vy / len) * max;
    } else if (len < min) {
      // Always show a little curl, lifted towards the page centre.
      const cx =
        (t.spec.pageW / 2 - rest.x) *
        (t.spec.backMode === 'paper' && t.spec.direction === 'prev' ? -1 : 1);
      const cy = t.spec.pageH / 2 - rest.y;
      const cl = Math.hypot(cx, cy) || 1;
      vx = (cx / cl) * min;
      vy = (cy / cl) * min;
    }
    if (t.spec.backMode === 'paper' && t.spec.direction === 'prev') vx = Math.abs(vx);
    t.setTarget({ x: rest.x + vx, y: rest.y + vy });
    this.renderer?.render(t.frame());
  }

  private unpeek(): void {
    const t = this.turn;
    if (!t || t.phase !== 'peek' || t.animating) return;
    t.animateTo(t.spec.rest, {
      duration: 160,
      onDone: () => {
        if (this.turn === t && t.phase === 'peek') this.end();
      },
    });
    this.kick();
  }

  protected onPointerUp(e: PointerEvent): void {
    this.checkMarginTap(e);
    const wasPinching = this.pinch.size >= 2 && this.pinch.has(e.pointerId);
    this.pinch.delete(e.pointerId);
    if (wasPinching) {
      this.endPinch();
      return;
    }
    if (this.pinch.size < 2) this.pinchStart = null;
    if (this.pan && e.pointerId === this.pan.pointerId) {
      const pan = this.pan;
      this.pan = null;
      const book = this.bookEl()?.nativeElement;
      if (book && book.style.transform) {
        book.style.transition = 'transform 180ms ease-out';
        book.style.transform = '';
        setTimeout(() => (book.style.transition = ''), 200);
      }
      // A tap (no drag) while zoomed in: the outer fifth of the screen on each side turns the page;
      // a finger tap in the middle shows or hides the toolbars.
      const still = Math.hypot(e.clientX - pan.x, e.clientY - pan.y) < 10 && performance.now() - pan.t0 < 500;
      if (still) {
        const r = this.stage().nativeElement.getBoundingClientRect();
        const fx = (e.clientX - r.left) / Math.max(1, r.width);
        const side: TurnDirection | null = fx < 0.2 ? 'prev' : fx > 0.8 ? 'next' : null;
        if (side) {
          if (this.canTurn(side)) this.zoomedTurn(side);
        } else if (e.pointerType !== 'mouse') {
          this.touchStart = null;
          this.chrome.tapToggle();
        }
        return;
      }
      const dir: TurnDirection | null = Math.abs(pan.over) > 90 && Math.abs(pan.over) > Math.abs(pan.overY) ? (pan.over > 0 ? 'next' : 'prev') : null;
      if (dir && this.canTurn(dir)) {
        this.zoomedTurn(dir);
        return;
      }
      if (e.pointerType === 'touch' && performance.now() - pan.t < 80) this.startGlide(pan.vx, pan.vy);
      return;
    }
    this.swipe = null;
    const drag = this.drag;
    const turn = this.turn;
    if (!drag || !turn || e.pointerId !== drag.pointerId) return;
    this.drag = null;
    if (!drag.moved) {
      // A click on the edge turns the page.
      this.settle(true, { arc: true });
      return;
    }
    const progress = turn.progress();
    const fling = drag.velocity * 1000; // progress per second
    const complete = fling > 1.4 ? progress > 0.03 : fling < -1.4 ? false : progress > 0.38;
    this.settle(complete);
  }

  /** A finger tap on the desk beside the page (not on it) shows or hides the toolbars. */
  private checkMarginTap(e: PointerEvent): void {
    const start = this.touchStart;
    if (!start || start.pointerId !== e.pointerId) return;
    this.touchStart = null;
    if (Math.hypot(e.clientX - start.x, e.clientY - start.y) > 10 || this.drag || this.turn) return;
    if (!this.layout().fits) return; // zoomed in: the tap zones handle it
    const book = this.bookEl()?.nativeElement;
    const target = start.target;
    if (!book || !(target instanceof Node) || book.contains(target)) return;
    if (!this.stage().nativeElement.contains(target)) return;
    this.chrome.tapToggle();
  }

  protected onPointerCancel(e: PointerEvent): void {
    this.touchStart = null;
    const wasPinching = this.pinch.size >= 2 && this.pinch.has(e.pointerId);
    this.pinch.delete(e.pointerId);
    if (wasPinching) this.endPinch();
    this.pinchStart = null;
    this.pan = null;
    this.swipe = null;
    if (this.drag && e.pointerId === this.drag.pointerId) {
      this.drag = null;
      this.settle(false);
    }
  }

  protected onPointerLeave(e: PointerEvent): void {
    if (e.pointerType === 'mouse' && !this.drag) {
      this.cursor.set(null);
      this.unpeek();
    }
  }

  private cancelInteraction(): void {
    this.swipe = null;
    if (this.drag) {
      this.drag = null;
      this.settle(false);
    }
  }

  // ─── zoom: pinch and ctrl+wheel ───────────────────────────────────────────

  private startPinch(): void {
    const [a, b] = [...this.pinch.values()];
    if (!a || !b) return;
    cancelAnimationFrame(this.glide);
    this.pan = null;
    const z0 = this.ctrl.zoomPercent();
    this.pinchStart = { dist: Math.hypot(a.x - b.x, a.y - b.y), zoom: z0 };
    const m0 = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    const book = this.bookEl()?.nativeElement;
    if (!book) return;
    const r = book.getBoundingClientRect();
    const q = { x: m0.x - r.left, y: m0.y - r.top };
    book.style.transformOrigin = `${q.x}px ${q.y}px`;
    book.style.willChange = 'transform';
    this.livePinch = { z0, m0, q, s: 1, m: m0 };
  }

  /** Follows the fingers at frame rate with a CSS transform; no re-layout or re-render until release. */
  private updatePinch(): void {
    const [a, b] = [...this.pinch.values()];
    const start = this.pinchStart;
    const live = this.livePinch;
    if (!a || !b || !start || !live || start.dist < 10) return;
    const ratio = Math.hypot(a.x - b.x, a.y - b.y) / start.dist;
    const zoom = Math.min(8, Math.max(0.25, start.zoom * ratio));
    live.s = zoom / live.z0;
    live.m = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    const tx = live.m.x - live.m0.x;
    const ty = live.m.y - live.m0.y;
    const book = this.bookEl()?.nativeElement;
    if (book) book.style.transform = `translate(${tx}px, ${ty}px) scale(${live.s})`;
  }

  /** Applies the pinched zoom and keeps the point between the fingers where it is. */
  private endPinch(): void {
    const live = this.livePinch;
    this.livePinch = null;
    this.pinchStart = null;
    const book = this.bookEl()?.nativeElement;
    if (!live || !book) return;
    if (Math.abs(live.s - 1) < 0.01) {
      book.style.transform = book.style.transformOrigin = book.style.willChange = '';
      return;
    }
    this.ctrl.setZoom('custom', live.z0 * live.s);
    // Keep the scaled preview until the new layout is on screen, then anchor and drop it.
    afterNextRender(
      () => {
        book.style.transform = book.style.transformOrigin = book.style.willChange = '';
        const r = book.getBoundingClientRect();
        const stage = this.stage().nativeElement;
        stage.scrollLeft += r.left + live.q.x * live.s - live.m.x;
        stage.scrollTop += r.top + live.q.y * live.s - live.m.y;
      },
      { injector: this.injector },
    );
  }

  /** Turn while zoomed in: a plain turn, then start the new page where reading continues. */
  private zoomedTurn(dir: TurnDirection): void {
    cancelAnimationFrame(this.glide);
    // Forward: start at the top-left of the new page. Back: at its end, where you left it.
    this.flipScroll = dir === 'next' ? { x: 0, y: 0 } : { x: 1, y: 1 };
    if (dir === 'next') this.ctrl.next();
    else this.ctrl.prev();
  }

  /** Touch pan keeps moving briefly after the finger lifts, slowing down. */
  private startGlide(vx: number, vy: number): void {
    const stage = this.stage().nativeElement;
    let last = performance.now();
    const step = (now: number): void => {
      const dt = now - last;
      last = now;
      stage.scrollLeft += vx * dt;
      stage.scrollTop += vy * dt;
      const decay = Math.pow(0.995, dt);
      vx *= decay;
      vy *= decay;
      if (Math.hypot(vx, vy) > 0.02) this.glide = requestAnimationFrame(step);
    };
    if (Math.hypot(vx, vy) > 0.1) this.glide = requestAnimationFrame(step);
  }

  protected onWheel(e: WheelEvent): void {
    if (e.ctrlKey || e.metaKey) {
      e.preventDefault();
      this.ctrl.zoomBy(Math.exp(-e.deltaY * (e.deltaMode === 1 ? 0.05 : 0.0022)));
      return;
    }
    if (!this.layout().fits || !this.settings.reading().wheelTurnsPages) return;
    e.preventDefault();
    const now = performance.now();
    const delta = Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
    if (now < this.wheelLockUntil) {
      // Keep the lock while a trackpad gesture is still coasting.
      this.wheelLockUntil = now + 220;
      return;
    }
    this.wheelAccum += delta * (e.deltaMode === 1 ? 30 : 1);
    if (Math.abs(this.wheelAccum) > 60) {
      const dir: TurnDirection = this.wheelAccum > 0 ? 'next' : 'prev';
      this.wheelAccum = 0;
      this.wheelLockUntil = now + 380;
      if (dir === 'next') this.ctrl.next();
      else this.ctrl.prev();
    }
  }

  protected onScroll(): void {
    if (this.layout().fits) return;
    const el = this.stage().nativeElement;
    const maxX = el.scrollWidth - el.clientWidth;
    const maxY = el.scrollHeight - el.clientHeight;
    this.store.reader.setScroll(
      this.ctrl.bookId(),
      maxX > 0 ? el.scrollLeft / maxX : 0,
      maxY > 0 ? el.scrollTop / maxY : 0,
    );
  }
}

/** Copy a page image and paint annotation marks on top, for the curl texture. */
function withAnnotations(
  source: HTMLCanvasElement,
  paint: ((ctx: CanvasRenderingContext2D) => void) | null,
): TextureSource {
  if (!paint) return source;
  const c = document.createElement('canvas');
  c.width = source.width;
  c.height = source.height;
  const ctx = c.getContext('2d');
  if (!ctx) return source;
  ctx.drawImage(source, 0, 0);
  paint(ctx);
  return c;
}
