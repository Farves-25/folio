import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  afterNextRender,
  computed,
  inject,
  input,
  signal,
  viewChild,
} from '@angular/core';
import type { Annotation, AnnotationToolId, Id, InkPoint, PdfRect } from '../../core/models';
import { AppStore } from '../../core/store/app-store';
import { ReaderController } from '../../reader/reader-controller';
import { ReaderSession } from '../../reader/reader-session';
import { ReaderAppearance } from '../../reader/services/reader-appearance.service';
import { inkHex, markerHex } from '../annotation-colors';
import { AnnotationService } from '../annotation.service';
import {
  type Mark,
  type TextMark,
  type Vec,
  type ViewRect,
  TEXTBOX_PADDING,
  annotationBounds,
  apply,
  arrowHeadPath,
  ellipsePath,
  hitTest,
  inkBounds,
  invert,
  isResizable,
  marksFor,
  penOutline,
  pointInPolygon,
  polylinePath,
  rectPath,
  rectToView,
  stampSize,
  translate,
  viewToPdfRect,
  withRect,
} from '../geometry';
import { ANNOTATION_FONT } from '../paint';

export type { AnnotationPainter } from '../paint';

/** Tools that draw on the page (and so take pointer input over the text). */
const SURFACE_TOOLS = new Set<AnnotationToolId>(['pen', 'highlighter', 'eraser', 'lasso', 'shape', 'textbox', 'sticky', 'stamp', 'area']);
const CURSORS: Partial<Record<AnnotationToolId, string>> = {
  pen: 'crosshair',
  highlighter: 'crosshair',
  eraser: 'none',
  lasso: 'crosshair',
  shape: 'crosshair',
  area: 'crosshair',
  textbox: 'text',
  sticky: 'copy',
  stamp: 'copy',
};
/** Eraser radius in CSS px. */
const ERASER_PX = 10;

interface Group {
  readonly id: Id;
  readonly marks: readonly Mark[];
}

type Draft =
  | { readonly kind: 'ink'; readonly tool: 'pen' | 'highlighter'; readonly points: readonly InkPoint[] }
  | { readonly kind: 'lasso'; readonly points: readonly Vec[] }
  | { readonly kind: 'box'; readonly tool: 'shape' | 'area' | 'textbox'; readonly from: Vec; readonly to: Vec };

type Gesture =
  | { readonly kind: 'draft'; readonly pointerId: number }
  | { readonly kind: 'erase'; readonly pointerId: number }
  | { readonly kind: 'move'; readonly pointerId: number; readonly start: Vec }
  | { readonly kind: 'resize'; readonly pointerId: number; readonly id: Id; readonly anchor: Vec };

interface Editor {
  readonly id: Id | null;
  readonly rect: ViewRect;
  readonly text: string;
  readonly fontSize: number;
  readonly color: string;
}

/**
 * The annotation layer of one page: draws the page's annotations as SVG (same
 * marks as the canvas painter used for curl textures and print), runs the
 * drawing tools, and lets the selection be moved and resized.
 */
@Component({
  selector: 'fo-page-annotations',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'pointer-events-none absolute inset-0' },
  template: `
    <svg
      class="absolute inset-0 h-full w-full overflow-visible"
      [style.mix-blend-mode]="dark() ? null : 'multiply'"
      [style.filter]="appearance.filterCss()"
      [attr.viewBox]="viewBox()"
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      @for (g of markerGroups(); track g.id) {
        <g [attr.transform]="offsetFor(g.id)" [attr.opacity]="erasing().has(g.id) ? 0.2 : null">
          @for (m of g.marks; track $index) {
            @if (m.kind === 'path') {
              <path
                [attr.d]="m.d"
                [attr.fill]="m.fill ?? 'none'"
                [attr.stroke]="m.stroke ?? 'none'"
                [attr.stroke-width]="m.width || null"
                [attr.stroke-linecap]="m.cap ?? 'butt'"
                stroke-linejoin="round"
                [attr.opacity]="m.opacity"
              />
            }
          }
        </g>
      }
      @if (markerDraft(); as d) {
        <path [attr.d]="d.d" fill="none" [attr.stroke]="d.stroke" [attr.stroke-width]="d.width" stroke-linecap="round" stroke-linejoin="round" [attr.opacity]="d.opacity" />
      }
    </svg>

    <svg
      class="absolute inset-0 h-full w-full overflow-visible"
      [style.filter]="appearance.filterCss()"
      [attr.viewBox]="viewBox()"
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      @for (g of inkGroups(); track g.id) {
        <g [attr.transform]="offsetFor(g.id)" [attr.opacity]="erasing().has(g.id) ? 0.2 : null">
          @for (m of g.marks; track $index) {
            @if (m.kind === 'path') {
              <path
                [attr.d]="m.d"
                [attr.fill]="m.fill ?? 'none'"
                [attr.stroke]="m.stroke ?? 'none'"
                [attr.stroke-width]="m.width || null"
                [attr.stroke-linecap]="m.cap ?? 'butt'"
                [attr.stroke-dasharray]="m.dash?.join(' ') ?? null"
                stroke-linejoin="round"
                [attr.opacity]="m.opacity"
              />
            } @else if (!m.wrap) {
              <text
                [attr.x]="m.box.x + m.box.w / 2"
                [attr.y]="m.box.y + m.box.h / 2 + m.size * 0.04"
                text-anchor="middle"
                dominant-baseline="central"
                [attr.font-size]="m.size"
                [attr.font-weight]="m.weight"
                [attr.letter-spacing]="m.tracking * m.size"
                [attr.fill]="m.color"
                [attr.font-family]="font"
              >
                {{ m.text }}
              </text>
            }
          }
        </g>
      }
      @if (inkDraft(); as d) {
        <path [attr.d]="d.d" [attr.fill]="d.fill" [attr.stroke]="d.stroke" [attr.stroke-width]="d.width" stroke-linecap="round" stroke-linejoin="round" [attr.stroke-dasharray]="d.dash" />
      }
      @if (eraser(); as e) {
        <circle [attr.cx]="e[0]" [attr.cy]="e[1]" [attr.r]="eraserRadius()" fill="rgb(255 255 255 / 0.4)" stroke="rgb(0 0 0 / 0.55)" [attr.stroke-width]="1 / scale()" />
      }
    </svg>

    @for (tb of textBoxes(); track tb.id) {
      <div
        class="annot-textbox absolute overflow-hidden whitespace-pre-wrap break-words"
        [style.left.px]="(tb.mark.box.x + offsetX(tb.id)) * scale()"
        [style.top.px]="(tb.mark.box.y + offsetY(tb.id)) * scale()"
        [style.width.px]="tb.mark.box.w * scale()"
        [style.height.px]="tb.mark.box.h * scale()"
        [style.font-size.px]="tb.mark.size * scale()"
        [style.color]="tb.mark.color"
        [style.font-family]="font"
        [style.filter]="appearance.filterCss()"
        [style.opacity]="erasing().has(tb.id) ? 0.2 : null"
      >{{ tb.mark.text }}</div>
    }

    @if (frame(); as fr) {
      <div
        class="annot-selection annot-interactive"
        data-annot-frame
        [style.left.px]="fr.x"
        [style.top.px]="fr.y"
        [style.width.px]="fr.w"
        [style.height.px]="fr.h"
        (pointerdown)="startMove($event)"
        (pointermove)="onMove($event)"
        (pointerup)="onUp($event)"
        (pointercancel)="cancelGesture()"
        (dblclick)="editSelected()"
      >
        @if (fr.resizable) {
          <div class="annot-handle" (pointerdown)="startResize($event)" aria-hidden="true"></div>
        }
      </div>
    }

    @if (editor(); as ed) {
      <textarea
        #editorEl
        class="annot-editor annot-interactive"
        aria-label="Text box"
        placeholder="Type…"
        [style.left.px]="ed.rect.x * scale()"
        [style.top.px]="ed.rect.y * scale()"
        [style.width.px]="ed.rect.w * scale()"
        [style.height.px]="ed.rect.h * scale()"
        [style.font-size.px]="ed.fontSize * scale()"
        [style.padding.px]="padding * scale()"
        [style.color]="ed.color"
        [style.font-family]="font"
        [value]="ed.text"
        (keydown)="onEditorKey($event)"
        (blur)="commitEditor()"
        (pointerdown)="$event.stopPropagation()"
      ></textarea>
    }

    @if (surface()) {
      <div
        class="annot-interactive absolute inset-0"
        [style.cursor]="cursor()"
        style="touch-action: none"
        (pointerdown)="onDown($event)"
        (pointermove)="onMove($event)"
        (pointerup)="onUp($event)"
        (pointercancel)="cancelGesture()"
        (pointerleave)="eraser.set(null)"
      ></div>
    }
  `,
})
export class PageAnnotationsComponent {
  private readonly store = inject(AppStore);
  private readonly session = inject(ReaderSession);
  private readonly ctrl = inject(ReaderController);
  private readonly svc = inject(AnnotationService);
  protected readonly appearance = inject(ReaderAppearance);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  readonly page = input.required<number>();
  readonly width = input.required<number>();
  readonly height = input.required<number>();

  protected readonly font = ANNOTATION_FONT;
  protected readonly padding = TEXTBOX_PADDING;
  private readonly editorEl = viewChild<ElementRef<HTMLTextAreaElement>>('editorEl');

  private readonly size = computed(() => this.session.sizeOf(this.page()));
  private readonly t = computed(() => this.size().transform);
  private readonly inv = computed(() => invert(this.t()));
  /** CSS px per view unit. */
  protected readonly scale = computed(() => this.width() / this.size().width);
  protected readonly viewBox = computed(() => `0 0 ${this.size().width} ${this.size().height}`);
  protected readonly dark = this.appearance.dark;

  private readonly tool = computed(() => this.store.annotations.tool());
  protected readonly surface = computed(() => SURFACE_TOOLS.has(this.tool().active));
  protected readonly cursor = computed(() => CURSORS[this.tool().active] ?? 'default');

  private readonly annotations = computed(() => this.svc.forPage(this.ctrl.bookId(), this.page()));

  private readonly groups = computed(() => {
    const t = this.t();
    const dark = this.dark();
    return this.annotations().map((a) => ({ a, marks: marksFor(a, t, dark) }));
  });
  /** Highlights, markers and fills: blended onto the paper. */
  protected readonly markerGroups = computed<Group[]>(() =>
    this.groups()
      .map(({ a, marks }) => ({ id: a.id, marks: marks.filter((m) => m.kind === 'path' && m.blend === 'multiply') }))
      .filter((g) => g.marks.length),
  );
  /** Everything opaque: ink, shapes, stamps, notes. */
  protected readonly inkGroups = computed<Group[]>(() =>
    this.groups()
      .map(({ a, marks }) => ({ id: a.id, marks: marks.filter((m) => !(m.kind === 'path' && m.blend === 'multiply')) }))
      .filter((g) => g.marks.length),
  );
  protected readonly textBoxes = computed(() => {
    const editing = this.svc.editingText();
    const out: { id: Id; mark: TextMark }[] = [];
    for (const { a, marks } of this.groups()) {
      if (a.id === editing) continue;
      for (const m of marks) if (m.kind === 'text' && m.wrap) out.push({ id: a.id, mark: m });
    }
    return out;
  });

  // ── interaction state ──
  private readonly draft = signal<Draft | null>(null);
  protected readonly erasing = signal<ReadonlySet<Id>>(new Set());
  protected readonly eraser = signal<Vec | null>(null);
  private readonly dragDelta = signal<Vec | null>(null);
  private readonly resizeRect = signal<ViewRect | null>(null);
  private readonly newEditor = signal<Editor | null>(null);
  private gesture: Gesture | null = null;
  private downAt: { x: number; y: number } | null = null;

  protected readonly eraserRadius = computed(() => ERASER_PX / this.scale());

  private readonly selectedHere = computed(() => {
    const sel = this.svc.selection();
    if (!sel || sel.bookId !== this.ctrl.bookId()) return [];
    return this.svc.selected().filter((a) => a.page === this.page());
  });

  /** Selection frame in CSS px. */
  protected readonly frame = computed(() => {
    const selected = this.selectedHere();
    const tool = this.tool().active;
    if (!selected.length || this.svc.editingText() || (tool !== 'select' && tool !== 'lasso' && !this.isMarkupTool(tool))) return null;
    const t = this.t();
    const k = this.scale();
    const resize = this.resizeRect();
    let r: ViewRect;
    if (resize) r = resize;
    else {
      const views = selected.map((a) => rectToView(t, annotationBounds(a)));
      const x1 = Math.min(...views.map((v) => v.x));
      const y1 = Math.min(...views.map((v) => v.y));
      const x2 = Math.max(...views.map((v) => v.x + v.w));
      const y2 = Math.max(...views.map((v) => v.y + v.h));
      r = { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
    }
    const d = this.dragDelta() ?? [0, 0];
    const pad = 3 / k;
    return {
      x: (r.x + d[0] - pad) * k,
      y: (r.y + d[1] - pad) * k,
      w: (r.w + 2 * pad) * k,
      h: (r.h + 2 * pad) * k,
      resizable: selected.length === 1 && !!selected[0] && isResizable(selected[0]),
    };
  });

  protected readonly editor = computed<Editor | null>(() => {
    const fresh = this.newEditor();
    if (fresh) return fresh;
    const id = this.svc.editingText();
    const a = id ? this.svc.get(id) : undefined;
    if (!a || a.type !== 'textbox' || a.page !== this.page() || a.bookId !== this.ctrl.bookId()) return null;
    return { id: a.id, rect: rectToView(this.t(), a.rect), text: a.text, fontSize: a.fontSize, color: inkHex(a.color) };
  });

  protected readonly markerDraft = computed(() => {
    const d = this.draft();
    if (d?.kind !== 'ink' || d.tool !== 'highlighter') return null;
    const tool = this.tool();
    return {
      d: polylinePath(d.points),
      stroke: markerHex(tool.color),
      width: tool.highlighterSize,
      opacity: (this.dark() ? 0.34 : 0.75) * tool.opacity,
    };
  });

  protected readonly inkDraft = computed(() => {
    const d = this.draft();
    if (!d) return null;
    const tool = this.tool();
    const ink = inkHex(tool.color);
    const thin = 1.2 / this.scale();
    if (d.kind === 'ink') {
      if (d.tool !== 'pen') return null;
      return { d: penOutline(d.points, tool.penSize), fill: ink, stroke: 'none', width: 0, dash: null };
    }
    if (d.kind === 'lasso') return { d: polylinePath(d.points) + 'Z', fill: 'rgb(0 0 0 / 0.04)', stroke: '#555', width: thin, dash: `${4 * thin} ${3 * thin}` };
    const r = boxOf(d.from, d.to);
    if (d.tool === 'area') return { d: rectPath(r), fill: markerHex(tool.color) + '66', stroke: ink, width: thin, dash: `${5 * thin} ${3 * thin}` };
    if (d.tool === 'textbox') return { d: rectPath(r), fill: 'none', stroke: ink, width: thin, dash: `${4 * thin} ${3 * thin}` };
    const width = Math.max(1, tool.penSize);
    switch (tool.shape) {
      case 'rect':
        return { d: rectPath(r), fill: 'none', stroke: ink, width, dash: null };
      case 'ellipse':
        return { d: ellipsePath(r), fill: 'none', stroke: ink, width, dash: null };
      case 'line':
        return { d: `M${d.from[0]} ${d.from[1]}L${d.to[0]} ${d.to[1]}`, fill: 'none', stroke: ink, width, dash: null };
      case 'arrow':
        return { d: `M${d.from[0]} ${d.from[1]}L${d.to[0]} ${d.to[1]}` + arrowHeadPath(d.from, d.to, width), fill: ink, stroke: ink, width, dash: null };
    }
  });

  constructor() {
    // Clicking an annotation (with the select or a text tool) selects it.
    const el = this.host.nativeElement;
    const onDown = (e: PointerEvent): void => {
      this.downAt = e.button === 0 ? { x: e.clientX, y: e.clientY } : null;
    };
    const onUp = (e: PointerEvent): void => {
      const start = this.downAt;
      this.downAt = null;
      if (!start || this.surface() || Math.hypot(e.clientX - start.x, e.clientY - start.y) > 4) return;
      if (e.target instanceof Element && e.target.closest('.annot-interactive')) return;
      const selection = document.getSelection();
      if (selection && !selection.isCollapsed) return;
      const p = this.viewPoint(e);
      const hit = [...this.annotations()].reverse().find((a) => hitTest(a, this.t(), p, 4 / this.scale()));
      if (hit) {
        this.svc.select(hit.bookId, [hit.id]);
        e.stopPropagation();
      } else if (this.svc.selection()) this.svc.clearSelection();
    };
    let parent: HTMLElement | null = null;
    afterNextRender(() => {
      parent = el.parentElement;
      parent?.addEventListener('pointerdown', onDown);
      parent?.addEventListener('pointerup', onUp);
    });
    inject(DestroyRef).onDestroy(() => {
      parent?.removeEventListener('pointerdown', onDown);
      parent?.removeEventListener('pointerup', onUp);
    });
  }

  protected offsetFor(id: Id): string | null {
    const d = this.dragDelta();
    return d && this.svc.isSelected(id) ? `translate(${d[0]} ${d[1]})` : null;
  }

  protected offsetX(id: Id): number {
    const d = this.dragDelta();
    return d && this.svc.isSelected(id) ? d[0] : 0;
  }

  protected offsetY(id: Id): number {
    const d = this.dragDelta();
    return d && this.svc.isSelected(id) ? d[1] : 0;
  }

  private isMarkupTool(tool: AnnotationToolId): boolean {
    return tool === 'highlight' || tool === 'underline' || tool === 'strikeout' || tool === 'squiggly';
  }

  private viewPoint(e: PointerEvent): [number, number] {
    const box = this.host.nativeElement.getBoundingClientRect();
    const k = this.size().width / (box.width || 1);
    return [(e.clientX - box.left) * k, (e.clientY - box.top) * k];
  }

  private pdfPoint(p: Vec): [number, number] {
    return apply(this.inv(), p[0], p[1]);
  }

  // ── drawing surface ──

  protected onDown(e: PointerEvent): void {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    if (this.editor()) {
      this.commitEditor();
      return;
    }
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    const p = this.viewPoint(e);
    const tool = this.tool();
    switch (tool.active) {
      case 'pen':
      case 'highlighter':
        this.gesture = { kind: 'draft', pointerId: e.pointerId };
        this.draft.set({ kind: 'ink', tool: tool.active, points: [[p[0], p[1], pressureOf(e)]] });
        break;
      case 'lasso':
        this.svc.clearSelection();
        this.gesture = { kind: 'draft', pointerId: e.pointerId };
        this.draft.set({ kind: 'lasso', points: [p] });
        break;
      case 'shape':
      case 'area':
      case 'textbox':
        this.gesture = { kind: 'draft', pointerId: e.pointerId };
        this.draft.set({ kind: 'box', tool: tool.active, from: p, to: p });
        break;
      case 'eraser':
        this.gesture = { kind: 'erase', pointerId: e.pointerId };
        this.erasing.set(new Set());
        this.eraseAt(p);
        break;
      case 'sticky':
        this.addSticky(p);
        break;
      case 'stamp':
        this.addStamp(p);
        break;
      default:
        break;
    }
  }

  protected onMove(e: PointerEvent): void {
    const g = this.gesture;
    if (this.surface() || g) e.stopPropagation();
    if (this.tool().active === 'eraser' && !g) this.eraser.set(this.viewPoint(e));
    if (!g || g.pointerId !== e.pointerId) return;
    const events = typeof e.getCoalescedEvents === 'function' ? e.getCoalescedEvents() : [];
    const samples = events.length ? events : [e];
    if (g.kind === 'erase') {
      for (const s of samples) this.eraseAt(this.viewPoint(s));
      this.eraser.set(this.viewPoint(e));
      return;
    }
    if (g.kind === 'move') {
      const p = this.viewPoint(e);
      this.dragDelta.set([p[0] - g.start[0], p[1] - g.start[1]]);
      return;
    }
    if (g.kind === 'resize') {
      const p = this.viewPoint(e);
      this.resizeRect.set(boxOf(g.anchor, [Math.max(p[0], g.anchor[0] + 8), Math.max(p[1], g.anchor[1] + 8)]));
      return;
    }
    const d = this.draft();
    if (!d) return;
    if (d.kind === 'ink') {
      const minStep = 0.75 / this.scale();
      const points = [...d.points];
      for (const s of samples) {
        const raw = this.viewPoint(s);
        const last = points[points.length - 1];
        if (last && Math.hypot(raw[0] - last[0], raw[1] - last[1]) < minStep) continue;
        // Light streamlining takes the jitter out of mouse and finger strokes.
        const k = s.pointerType === 'pen' ? 0.75 : 0.55;
        const x = last ? last[0] + (raw[0] - last[0]) * k : raw[0];
        const y = last ? last[1] + (raw[1] - last[1]) * k : raw[1];
        points.push([x, y, pressureOf(s)]);
      }
      this.draft.set({ ...d, points });
    } else if (d.kind === 'lasso') {
      this.draft.set({ ...d, points: [...d.points, this.viewPoint(e)] });
    } else {
      this.draft.set({ ...d, to: this.viewPoint(e) });
    }
  }

  protected onUp(e: PointerEvent): void {
    const g = this.gesture;
    if (!g || g.pointerId !== e.pointerId) return;
    e.stopPropagation();
    this.gesture = null;
    if (g.kind === 'erase') {
      const ids = [...this.erasing()];
      this.erasing.set(new Set());
      if (ids.length) this.svc.remove(ids, ids.length === 1 ? 'Erase' : `Erase ${ids.length} marks`);
      return;
    }
    if (g.kind === 'move') {
      const d = this.dragDelta();
      this.dragDelta.set(null);
      if (d && Math.hypot(d[0], d[1]) > 0.5) this.moveSelection(d);
      return;
    }
    if (g.kind === 'resize') {
      const r = this.resizeRect();
      this.resizeRect.set(null);
      const a = this.svc.get(g.id);
      if (r && a) this.svc.replace([withRect(a, viewToPdfRect(this.inv(), r))], 'Resize');
      return;
    }
    const d = this.draft();
    this.draft.set(null);
    if (!d) return;
    if (d.kind === 'ink') this.finishInk(d.tool, d.points);
    else if (d.kind === 'lasso') this.finishLasso(d.points);
    else this.finishBox(d.tool, d.from, d.to);
  }

  protected cancelGesture(): void {
    this.gesture = null;
    this.draft.set(null);
    this.dragDelta.set(null);
    this.resizeRect.set(null);
    this.erasing.set(new Set());
  }

  private eraseAt(p: Vec): void {
    const tol = this.eraserRadius();
    const hits = this.annotations().filter((a) => !this.erasing().has(a.id) && hitTest(a, this.t(), p, tol));
    if (hits.length) this.erasing.set(new Set([...this.erasing(), ...hits.map((a) => a.id)]));
  }

  private base(): { bookId: Id; page: number; color: Annotation['color']; opacity: number } {
    const tool = this.tool();
    return { bookId: this.ctrl.bookId(), page: this.page(), color: tool.color, opacity: tool.opacity };
  }

  private finishInk(tool: 'pen' | 'highlighter', points: readonly InkPoint[]): void {
    if (!points.length) return;
    const settings = this.tool();
    const width = tool === 'pen' ? settings.penSize : settings.highlighterSize;
    const strokes = [{ points: points.map(([x, y, pr]): InkPoint => [...this.pdfPoint([x, y]), Math.round(pr * 100) / 100]) }];
    this.svc.create([{ ...this.base(), type: 'ink', tool, width, strokes, bounds: inkBounds(strokes, width) }], tool === 'pen' ? 'Draw' : 'Marker');
  }

  private finishLasso(points: readonly Vec[]): void {
    if (points.length < 3) return;
    const t = this.t();
    const picked = this.annotations().filter((a) => {
      if (a.type === 'ink') return a.strokes.some((s) => s.points.some(([x, y]) => pointInPolygon(apply(t, x, y), points)));
      const r = rectToView(t, annotationBounds(a));
      return pointInPolygon([r.x + r.w / 2, r.y + r.h / 2], points);
    });
    if (picked.length) this.svc.select(this.ctrl.bookId(), picked.map((a) => a.id));
  }

  private finishBox(tool: 'shape' | 'area' | 'textbox', from: Vec, to: Vec): void {
    const tiny = Math.abs(to[0] - from[0]) < 4 && Math.abs(to[1] - from[1]) < 4;
    const settings = this.tool();
    if (tool === 'area') {
      if (tiny) return;
      const created = this.svc.create([{ ...this.base(), type: 'area', rect: viewToPdfRect(this.inv(), boxOf(from, to)) }], 'Area highlight');
      this.selectCreated(created);
      return;
    }
    if (tool === 'textbox') {
      const r = tiny ? { x: from[0], y: from[1] - 10, w: 200, h: 56 } : boxOf(from, to);
      this.newEditor.set({ id: null, rect: r, text: '', fontSize: 13, color: inkHex(settings.color) });
      this.focusEditor();
      return;
    }
    const shape = settings.shape;
    let a = from;
    let b = to;
    if (tiny) {
      if (shape === 'line' || shape === 'arrow') b = [from[0] + 90, from[1]];
      else {
        a = [from[0] - 45, from[1] - 30];
        b = [from[0] + 45, from[1] + 30];
      }
    }
    const p1 = this.pdfPoint(a);
    const p2 = this.pdfPoint(b);
    const geometry: PdfRect =
      shape === 'line' || shape === 'arrow'
        ? [p1[0], p1[1], p2[0], p2[1]]
        : [Math.min(p1[0], p2[0]), Math.min(p1[1], p2[1]), Math.max(p1[0], p2[0]), Math.max(p1[1], p2[1])];
    const label = { rect: 'Rectangle', ellipse: 'Ellipse', line: 'Line', arrow: 'Arrow' }[shape];
    this.svc.create([{ ...this.base(), type: 'shape', shape, geometry, strokeWidth: Math.max(1, settings.penSize), fill: null }], label);
  }

  private addSticky(p: Vec): void {
    const created = this.svc.create([{ ...this.base(), type: 'sticky', point: this.pdfPoint([p[0] - 4, p[1] - 4]), text: '' }], 'Sticky note');
    this.selectCreated(created, true);
  }

  private addStamp(p: Vec): void {
    const kind = this.tool().stamp;
    const { w, h } = stampSize(kind);
    const c = this.pdfPoint(p);
    const rect: PdfRect = [c[0] - w / 2, c[1] - h / 2, c[0] + w / 2, c[1] + h / 2];
    this.selectCreated(this.svc.create([{ ...this.base(), type: 'stamp', stamp: kind, rect }], 'Stamp'));
  }

  private selectCreated(created: readonly Annotation[], focusComment = false): void {
    const a = created[0];
    if (!a) return;
    this.svc.select(a.bookId, [a.id]);
    this.svc.focusComment.set(focusComment);
    // Hand back to the select tool so the new mark can be edited right away.
    this.store.annotations.setTool('select');
  }

  // ── selection: move, resize, edit ──

  protected startMove(e: PointerEvent): void {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    this.gesture = { kind: 'move', pointerId: e.pointerId, start: this.viewPoint(e) };
  }

  protected startResize(e: PointerEvent): void {
    const a = this.selectedHere()[0];
    if (e.button !== 0 || !a) return;
    e.stopPropagation();
    e.preventDefault();
    const frame = (e.currentTarget as HTMLElement).parentElement;
    frame?.setPointerCapture(e.pointerId);
    const r = rectToView(this.t(), annotationBounds(a));
    this.gesture = { kind: 'resize', pointerId: e.pointerId, id: a.id, anchor: [r.x, r.y] };
    this.resizeRect.set(r);
  }

  private moveSelection(d: Vec): void {
    const o = this.pdfPoint([0, 0]);
    const p = this.pdfPoint(d);
    const dx = p[0] - o[0];
    const dy = p[1] - o[1];
    const moved = this.svc.selected().map((a) => translate(a, dx, dy));
    this.svc.replace(moved, moved.length === 1 ? 'Move' : `Move ${moved.length} annotations`);
  }

  protected editSelected(): void {
    const a = this.selectedHere()[0];
    if (a?.type !== 'textbox') return;
    this.svc.editingText.set(a.id);
    this.focusEditor();
  }

  private focusEditor(): void {
    queueMicrotask(() => {
      const el = this.editorEl()?.nativeElement;
      if (!el) return;
      el.focus();
      el.setSelectionRange(el.value.length, el.value.length);
    });
  }

  protected onEditorKey(e: KeyboardEvent): void {
    // Keep reader shortcuts (/, j, k…) out of the text box.
    e.stopPropagation();
    if (e.key === 'Escape' || (e.key === 'Enter' && (e.ctrlKey || e.metaKey))) {
      e.preventDefault();
      (e.target as HTMLTextAreaElement).blur();
    }
  }

  protected commitEditor(): void {
    const ed = this.editor();
    const el = this.editorEl()?.nativeElement;
    if (!ed || !el) return;
    const text = el.value.replace(/\s+$/, '');
    this.newEditor.set(null);
    this.svc.editingText.set(null);
    if (ed.id === null) {
      if (!text) return;
      const rect = viewToPdfRect(this.inv(), ed.rect);
      const created = this.svc.create([{ ...this.base(), type: 'textbox', rect, text, fontSize: ed.fontSize }], 'Text box');
      this.selectCreated(created);
      return;
    }
    const a = this.svc.get(ed.id);
    if (a?.type !== 'textbox' || a.text === text) return;
    if (!text) this.svc.remove([a.id], 'Delete text box');
    else this.svc.replace([{ ...a, text }], 'Edit text');
  }
}

function boxOf(a: Vec, b: Vec): ViewRect {
  return { x: Math.min(a[0], b[0]), y: Math.min(a[1], b[1]), w: Math.abs(b[0] - a[0]), h: Math.abs(b[1] - a[1]) };
}

function pressureOf(e: PointerEvent): number {
  return e.pointerType === 'pen' && e.pressure > 0 ? e.pressure : 0.5;
}

