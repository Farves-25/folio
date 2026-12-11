import { ChangeDetectionStrategy, Component, DOCUMENT, DestroyRef, inject, signal } from '@angular/core';
import type { Annotation, AnnotationColor, TextMarkupKind } from '../../core/models';
import { AppStore } from '../../core/store/app-store';
import { ReaderController } from '../../reader/reader-controller';
import { ReaderSession } from '../../reader/reader-session';
import { ToastService } from '../../shared/services/toast.service';
import { IconComponent, type IconName } from '../../shared/ui/icon.component';
import { COLOR_LABELS, MARKER_HEX, PALETTE_COLORS, inkHex } from '../annotation-colors';
import { AnnotationService } from '../annotation.service';
import { type PageSelection, selectionByPage } from '../selection';

const MARKUP_TOOLS = new Set(['highlight', 'underline', 'strikeout', 'squiggly']);

const MARKUPS: readonly { kind: Exclude<TextMarkupKind, 'highlight'>; icon: IconName; label: string }[] = [
  { kind: 'underline', icon: 'underline', label: 'Underline' },
  { kind: 'strikeout', icon: 'strikethrough', label: 'Strike through' },
  { kind: 'squiggly', icon: 'squiggle', label: 'Squiggly underline' },
];

/** What an extra action gets: the selection, where it is, and a way to highlight it. */
export interface SelectionContext {
  readonly text: string;
  readonly parts: readonly PageSelection[];
  /** Bounding box of the selection, in viewport pixels. */
  readonly rect: DOMRect;
  /** The sentence(s) around the selection, for dictionary context. */
  readonly sentence: string;
  /** Highlights the selection in the current colour and returns the new annotations. */
  highlight(): Annotation[];
}

/** Extra actions on selected text, registered by other features (dictionary, flashcards, notes, AI). */
export interface SelectionAction {
  readonly id: string;
  readonly icon: IconName;
  readonly label: string;
  readonly run: (ctx: SelectionContext) => void;
}

/**
 * Floating toolbar over selected text: highlight colours, underline styles,
 * copy and comment. With a text tool active, the selection is marked as soon
 * as the mouse is released.
 */
@Component({
  selector: 'fo-selection-toolbar',
  imports: [IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'contents' },
  template: `
    @if (pos(); as p) {
      <div
        class="selection-toolbar pop-in fixed z-40 flex items-center gap-0.5 rounded-xl border border-line bg-surface-raised p-1 shadow-lg"
        role="toolbar"
        aria-label="Selected text"
        [style.left.px]="p.x"
        [style.top.px]="p.y"
        (pointerdown)="$event.preventDefault()"
      >
        @for (c of palette; track c) {
          <button
            type="button"
            class="swatch-dot"
            [style.background]="marker[c]"
            [attr.aria-label]="'Highlight ' + labels[c].toLowerCase()"
            [title]="'Highlight ' + labels[c].toLowerCase()"
            (click)="mark('highlight', c)"
          ></button>
        }
        <span class="mx-1 h-5 w-px bg-line" aria-hidden="true"></span>
        @for (m of markups; track m.kind) {
          <button type="button" class="icon-btn h-8 w-8" [attr.aria-label]="m.label" [title]="m.label" (click)="mark(m.kind)">
            <fo-icon [name]="m.icon" [size]="16" [style.color]="ink()" />
          </button>
        }
        <span class="mx-1 h-5 w-px bg-line" aria-hidden="true"></span>
        <button type="button" class="icon-btn h-8 w-8" aria-label="Add comment" title="Highlight and comment" (click)="comment()">
          <fo-icon name="message" [size]="16" />
        </button>
        <button type="button" class="icon-btn h-8 w-8" aria-label="Copy" title="Copy (Ctrl+C)" (click)="copy()">
          <fo-icon name="copy" [size]="16" />
        </button>
        @for (a of actions(); track a.id) {
          <button type="button" class="icon-btn h-8 w-8" [attr.aria-label]="a.label" [title]="a.label" (click)="runAction(a)">
            <fo-icon [name]="a.icon" [size]="16" />
          </button>
        }
      </div>
    }
  `,
})
export class SelectionToolbarComponent {
  private readonly store = inject(AppStore);
  private readonly svc = inject(AnnotationService);
  private readonly session = inject(ReaderSession);
  private readonly ctrl = inject(ReaderController);
  private readonly toast = inject(ToastService);
  private readonly doc = inject(DOCUMENT);

  protected readonly palette = PALETTE_COLORS;
  protected readonly labels = COLOR_LABELS;
  protected readonly marker = MARKER_HEX;
  protected readonly markups = MARKUPS;

  protected readonly pos = signal<{ x: number; y: number } | null>(null);
  /** Feature actions (define, flashcard, add to note). */
  readonly actions = signal<readonly SelectionAction[]>([]);

  private pointerDown = false;
  private altHeld = false;
  private raf = 0;

  constructor() {
    const onSelection = (): void => this.schedule();
    const onDown = (e: PointerEvent): void => {
      if (e.target instanceof Element && e.target.closest('.selection-toolbar')) return;
      this.pointerDown = true;
      this.altHeld = e.altKey;
    };
    const onUp = (e: PointerEvent): void => {
      if (!this.pointerDown) return;
      this.pointerDown = false;
      this.altHeld = this.altHeld || e.altKey;
      // Text tools mark the selection straight away.
      const tool = this.store.annotations.tool().active;
      if (MARKUP_TOOLS.has(tool) && !this.altHeld && this.parts().length) {
        this.mark(tool as TextMarkupKind);
        return;
      }
      this.schedule();
    };
    const onScroll = (): void => {
      if (this.pos()) this.schedule();
    };
    this.doc.addEventListener('selectionchange', onSelection);
    this.doc.addEventListener('pointerdown', onDown, true);
    this.doc.addEventListener('pointerup', onUp, true);
    this.doc.addEventListener('scroll', onScroll, true);
    inject(DestroyRef).onDestroy(() => {
      cancelAnimationFrame(this.raf);
      this.doc.removeEventListener('selectionchange', onSelection);
      this.doc.removeEventListener('pointerdown', onDown, true);
      this.doc.removeEventListener('pointerup', onUp, true);
      this.doc.removeEventListener('scroll', onScroll, true);
    });
  }

  protected ink(): string {
    return inkHex(this.store.annotations.tool().color);
  }

  private range(): Range | null {
    const sel = this.doc.getSelection();
    if (!sel || sel.isCollapsed || !sel.rangeCount) return null;
    const range = sel.getRangeAt(0);
    const node = range.commonAncestorContainer;
    const el = node instanceof Element ? node : node.parentElement;
    if (!el?.closest('fo-book-view, fo-scroll-view')) return null;
    return range;
  }

  private parts(): PageSelection[] {
    const range = this.range();
    if (!range) return [];
    return selectionByPage(range, this.doc, (p) => this.session.sizeOf(p));
  }

  private schedule(): void {
    cancelAnimationFrame(this.raf);
    this.raf = requestAnimationFrame(() => this.place());
  }

  private place(): void {
    const range = this.range();
    if (!range || this.pointerDown) {
      if (!range) this.pos.set(null);
      return;
    }
    const r = range.getBoundingClientRect();
    if (!r.width && !r.height) {
      this.pos.set(null);
      return;
    }
    const w = 420;
    const x = Math.max(8, Math.min(window.innerWidth - w - 8, r.left + r.width / 2 - w / 2));
    const above = r.top - 52;
    // On touch screens the system copy/paste menu sits above the selection: go below it,
    // past the selection handles, unless there is no room there.
    const touch = matchMedia('(pointer: coarse)').matches;
    const below = r.bottom + (touch ? 34 : 10);
    const y = touch
      ? below < window.innerHeight - 60 ? below : Math.max(64, above)
      : above > 64 ? above : Math.min(window.innerHeight - 60, below);
    this.pos.set({ x, y });
  }

  protected mark(kind: TextMarkupKind, color?: AnnotationColor): void {
    const parts = this.parts();
    if (!parts.length) return;
    const tool = this.store.annotations.tool();
    const c = color ?? tool.color;
    if (color) this.store.annotations.setColor(color);
    const bookId = this.ctrl.bookId();
    const label = { highlight: 'Highlight', underline: 'Underline', strikeout: 'Strikethrough', squiggly: 'Squiggly underline' }[kind];
    this.svc.create(
      parts.map((p) => ({ type: kind, bookId, page: p.page, color: c, rects: p.rects, text: p.text, opacity: kind === 'highlight' ? tool.opacity : 1 })),
      label,
    );
    this.clear();
  }

  protected comment(): void {
    const parts = this.parts();
    if (!parts.length) return;
    const bookId = this.ctrl.bookId();
    const color = this.store.annotations.tool().color;
    const created = this.svc.create(
      parts.map((p) => ({ type: 'highlight' as const, bookId, page: p.page, color, rects: p.rects, text: p.text })),
      'Highlight with comment',
    );
    const first = created[0];
    this.clear();
    if (first) {
      this.svc.select(bookId, [first.id]);
      this.svc.focusComment.set(true);
    }
  }

  protected async copy(): Promise<void> {
    const text = this.parts()
      .map((p) => p.text)
      .join(' ');
    try {
      await navigator.clipboard.writeText(text);
      this.toast.show('Copied', { duration: 1500 });
    } catch {
      this.toast.show('Copying was blocked by the browser', { kind: 'error' });
    }
  }

  protected runAction(a: SelectionAction): void {
    const range = this.range();
    const parts = this.parts();
    if (!range || !parts.length) return;
    const text = parts.map((p) => p.text).join(' ');
    const rect = range.getBoundingClientRect();
    const sentence = sentenceAround(range, text);
    const bookId = this.ctrl.bookId();
    const color = this.store.annotations.tool().color;
    const highlight = (): Annotation[] =>
      this.svc.create(
        parts.map((p) => ({ type: 'highlight' as const, bookId, page: p.page, color, rects: p.rects, text: p.text })),
        'Highlight',
      );
    this.clear();
    a.run({ text, parts, rect, sentence, highlight });
  }

  private clear(): void {
    this.doc.getSelection()?.removeAllRanges();
    this.pos.set(null);
  }
}

/** The sentence containing a selection, from its text layer's text. */
function sentenceAround(range: Range, selected: string): string {
  const node = range.startContainer;
  const layer = (node instanceof Element ? node : node.parentElement)?.closest('.textLayer');
  const full = (layer?.textContent ?? '').replace(/\s+/g, ' ');
  const needle = selected.replace(/\s+/g, ' ').trim();
  const at = needle ? full.indexOf(needle) : -1;
  if (at < 0) return needle;
  const before = full.slice(0, at);
  const start = Math.max(before.lastIndexOf('. '), before.lastIndexOf('? '), before.lastIndexOf('! ')) + 1;
  const rest = full.slice(at + needle.length);
  const m = /[.!?](\s|$)/.exec(rest);
  const end = at + needle.length + (m ? m.index + 1 : Math.min(rest.length, 160));
  return full.slice(start, end).trim().slice(0, 400);
}
