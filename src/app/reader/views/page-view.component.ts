import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  type OnDestroy,
  computed,
  effect,
  inject,
  input,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import type { TextLayer } from 'pdfjs-dist';
import { spineGradientCss } from '../curl/curl-geometry';
import { ReaderSession } from '../reader-session';
import { MAX_PAGE_PIXELS, type RenderedPage } from '../render/page-renderer';
import { paperGrainUrl } from '../render/paper';
import { ReaderAppearance } from '../services/reader-appearance.service';
import { SearchService } from '../services/search.service';

/** Device-pixel width a page is rendered at for a given CSS width. Shared with the curl. */
export function pagePixelWidth(cssWidth: number, cssHeight: number): number {
  const dpr = Math.min(window.devicePixelRatio || 1, 3);
  let w = Math.round(cssWidth * dpr);
  const h = cssHeight * dpr;
  if (w * h > MAX_PAGE_PIXELS) w = Math.floor(Math.sqrt(MAX_PAGE_PIXELS * (cssWidth / cssHeight)));
  return Math.max(8, w);
}

interface HitRect {
  readonly key: string;
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
  readonly current: boolean;
}

/**
 * One PDF page: canvas (from the render cache), paper grain, the PDF.js text
 * layer for selection/search, search-hit marks, and slots for annotation layers.
 * Geometry is purely CSS-sized by the parent view.
 */
@Component({
  selector: 'fo-page-view',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: 'fo-page block overflow-hidden',
    '[style.width.px]': 'width()',
    '[style.height.px]': 'height()',
    '[style.background]': 'paperColor()',
    '[attr.data-page]': 'page()',
    role: 'group',
    '[attr.aria-label]': '"Page " + page()',
  },
  template: `
    <canvas #canvas class="absolute inset-0 block h-full w-full" [style.filter]="appearance.filterCss()" aria-hidden="true"></canvas>
    @if (!drawn()) {
      <div class="page-loading absolute inset-0" aria-hidden="true"></div>
    }
    <div class="page-grain pointer-events-none absolute inset-0" [style.background-image]="grain" aria-hidden="true"></div>
    <ng-content select="[foUnderlay]" />
    @for (hit of hitRects(); track hit.key) {
      <div
        class="search-hit pointer-events-none absolute"
        [class.current]="hit.current"
        [style.left.%]="hit.left"
        [style.top.%]="hit.top"
        [style.width.%]="hit.width"
        [style.height.%]="hit.height"
      ></div>
    }
    <div #textLayerEl class="textLayer" [class.hidden]="!textLayer()" [style.--total-scale-factor]="cssScale()"></div>
    <ng-content />
    @if (spine() !== 'none') {
      <div class="pointer-events-none absolute inset-0" [style.background]="spineCss()" aria-hidden="true"></div>
    }
  `,
})
export class PageViewComponent implements OnDestroy {
  protected readonly session = inject(ReaderSession);
  protected readonly appearance = inject(ReaderAppearance);
  private readonly search = inject(SearchService);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  readonly page = input.required<number>();
  readonly width = input.required<number>();
  readonly height = input.required<number>();
  /** Which edge touches the spine, for the gutter shadow. */
  readonly spine = input<'left' | 'right' | 'none'>('none');
  readonly spineStrength = input(1);
  readonly textLayer = input(true);
  /** Lower renders sooner. */
  readonly priority = input(0);

  private readonly canvas = viewChild.required<ElementRef<HTMLCanvasElement>>('canvas');
  private readonly textLayerEl = viewChild.required<ElementRef<HTMLDivElement>>('textLayerEl');

  protected readonly grain = `url(${paperGrainUrl()})`;
  protected readonly drawn = signal(false);
  protected readonly textReady = signal(false);
  protected readonly paperColor = computed(() => (this.appearance.dark() ? 'var(--page-dark)' : '#ffffff'));
  protected readonly cssScale = computed(() => this.width() / this.session.sizeOf(this.page()).width);
  protected readonly spineCss = computed(() =>
    spineGradientCss(this.width(), this.spine() === 'left' ? 'right' : 'left', this.spineStrength()),
  );

  /** The render currently on the canvas (the curl reuses it as a texture). */
  rendered: RenderedPage | null = null;

  private layer: TextLayer | null = null;
  private layerPage = 0;

  protected readonly hitRects = signal<readonly HitRect[]>([]);

  constructor() {
    // Paint from the render cache; request a sharper render when needed.
    effect((onCleanup) => {
      const renderer = this.session.renderer();
      const page = this.page();
      const w = this.width();
      const h = this.height();
      const dark = this.appearance.dark();
      if (!renderer || w < 2 || h < 2) return;
      const px = pagePixelWidth(w, h);
      let cancelled = false;
      onCleanup(() => (cancelled = true));
      untracked(() => {
        const exact = renderer.peek(page, px, dark);
        if (exact) {
          this.draw(exact);
          return;
        }
        const near = renderer.peekNear(page, px, dark);
        if (near && near !== this.rendered) this.draw(near);
        else if (!near && this.rendered?.page !== page) this.drawn.set(false);
        renderer
          .request(page, px, dark, this.priority())
          .then((r) => {
            if (!cancelled) this.draw(r);
          })
          .catch(() => undefined);
      });
    });

    // Text layer: built once per page, rescaled through a CSS variable afterwards.
    effect(() => {
      const enabled = this.textLayer();
      const page = this.page();
      const lib = this.session.lib();
      const ready = this.session.status() === 'ready';
      if (!enabled || !lib || !ready) return;
      untracked(() => {
        if (this.layerPage === page) return;
        void this.buildTextLayer(page);
      });
    });

    // Search hits on this page, measured on the text layer.
    effect(() => {
      const hits = this.search.hitsOnPage(this.page());
      const current = this.search.currentHit();
      const ready = this.textReady();
      untracked(() => this.hitRects.set(ready && hits.length ? this.measureHits(hits, current?.id ?? null) : []));
    });
  }

  ngOnDestroy(): void {
    this.stopWatching?.();
    this.layer?.cancel();
    this.layer = null;
    const c = this.canvas().nativeElement;
    c.width = c.height = 0;
  }

  /** Text-layer span elements, for selection → PDF coordinates (annotations). */
  textLayerElement(): HTMLDivElement {
    return this.textLayerEl().nativeElement;
  }

  private draw(r: RenderedPage): void {
    const c = this.canvas().nativeElement;
    if (c.width !== r.canvas.width || c.height !== r.canvas.height) {
      c.width = r.canvas.width;
      c.height = r.canvas.height;
    }
    const ctx = c.getContext('2d', { alpha: false });
    if (!ctx) return;
    ctx.drawImage(r.canvas, 0, 0);
    this.rendered = r;
    this.drawn.set(true);
  }

  private async buildTextLayer(page: number): Promise<void> {
    const lib = this.session.lib();
    if (!lib) return;
    this.layer?.cancel();
    this.layer = null;
    this.textReady.set(false);
    this.layerPage = page;
    const container = this.textLayerEl().nativeElement;
    container.replaceChildren();
    try {
      const [pdfPage, content] = await Promise.all([this.session.getPage(page), this.session.textContent(page)]);
      if (this.layerPage !== page) return;
      const layer = new lib.TextLayer({
        textContentSource: content,
        container,
        viewport: pdfPage.getViewport({ scale: this.cssScale() }),
      });
      this.layer = layer;
      await layer.render();
      if (this.layer !== layer) return;
      const end = document.createElement('div');
      end.className = 'endOfContent';
      container.append(end);
      this.watchSelection(container, end);
      this.textReady.set(true);
    } catch {
      /* cancelled or no text */
    }
  }

  private stopWatching: (() => void) | null = null;

  /**
   * As in pdf.js's viewer: while selecting, stretch the end-of-content div over
   * the layer and keep it right after the selection's focus, so dragging across
   * gaps between lines extends to nearby text instead of jumping to the page end.
   */
  private watchSelection(container: HTMLElement, end: HTMLElement): void {
    this.stopWatching?.();
    const reset = (): void => {
      container.classList.remove('selecting');
      if (end.parentNode !== container || container.lastChild !== end) container.append(end);
    };
    const onDown = (): void => container.classList.add('selecting');
    const onChange = (): void => {
      if (!container.classList.contains('selecting')) return;
      const sel = document.getSelection();
      if (!sel || !sel.rangeCount || !sel.focusNode || !container.contains(sel.focusNode)) return;
      let node: Node | null = sel.focusNode;
      while (node && node.parentNode !== container) node = node.parentNode;
      if (node && node !== end && node.nextSibling !== end) container.insertBefore(end, node.nextSibling);
    };
    container.addEventListener('pointerdown', onDown);
    document.addEventListener('selectionchange', onChange);
    document.addEventListener('pointerup', reset);
    document.addEventListener('pointercancel', reset);
    this.stopWatching = () => {
      container.removeEventListener('pointerdown', onDown);
      document.removeEventListener('selectionchange', onChange);
      document.removeEventListener('pointerup', reset);
      document.removeEventListener('pointercancel', reset);
    };
  }

  /** Map hits (character ranges of the page text) to rectangles via DOM ranges. */
  private measureHits(hits: ReturnType<SearchService['hitsOnPage']>, currentId: string | null): HitRect[] {
    const layer = this.layer;
    if (!layer) return [];
    const divs = layer.textDivs;
    const hostBox = this.host.nativeElement.getBoundingClientRect();
    if (hostBox.width === 0 || hostBox.height === 0) return [];
    const out: HitRect[] = [];
    for (const hit of hits) {
      for (const part of hit.parts) {
        const node = divs[part.item]?.firstChild;
        if (!(node instanceof Text)) continue;
        const range = document.createRange();
        const len = node.length;
        range.setStart(node, Math.min(part.start, len));
        range.setEnd(node, Math.min(part.end, len));
        let i = 0;
        for (const r of range.getClientRects()) {
          out.push({
            key: `${hit.id}:${part.item}:${i++}`,
            left: ((r.left - hostBox.left) / hostBox.width) * 100,
            top: ((r.top - hostBox.top) / hostBox.height) * 100,
            width: (r.width / hostBox.width) * 100,
            height: (r.height / hostBox.height) * 100,
            current: hit.id === currentId,
          });
        }
      }
    }
    return out;
  }
}
