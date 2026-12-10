import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  computed,
  effect,
  inject,
  linkedSignal,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import type { Annotation, AnnotationColor, StampKind, TextMarkupKind } from '../../core/models';
import { AppStore } from '../../core/store/app-store';
import { ToastService } from '../../shared/services/toast.service';
import { IconComponent, type IconName } from '../../shared/ui/icon.component';
import { COLOR_LABELS, PALETTE_COLORS, inkHex, markerHex } from '../annotation-colors';
import { AnnotationService, isTextMarkup, typeLabel } from '../annotation.service';
import { STAMP_LABELS } from '../geometry';
import { NotesService } from '../../notes/notes.service';
import { FlashcardService } from '../../study/flashcards.service';

const KINDS: readonly { kind: TextMarkupKind; icon: IconName; label: string }[] = [
  { kind: 'highlight', icon: 'highlighter', label: 'Highlight' },
  { kind: 'underline', icon: 'underline', label: 'Underline' },
  { kind: 'strikeout', icon: 'strikethrough', label: 'Strike through' },
  { kind: 'squiggly', icon: 'squiggle', label: 'Squiggly' },
];

const POPOVER_W = 288;

/** Edit the selected annotation(s): colour, style, comment, note text, tags; copy; delete. */
@Component({
  selector: 'fo-annotation-popover',
  imports: [IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'contents' },
  template: `
    @if (pos(); as p) {
      <div
        #panel
        class="annot-popover pop-in fixed z-40 flex flex-col gap-3 rounded-xl border border-line bg-surface-raised p-3 shadow-lg"
        role="dialog"
        [attr.aria-label]="title()"
        [style.left.px]="p.x"
        [style.top.px]="p.y"
        [style.width.px]="width"
        (keydown)="onKey($event)"
      >
        <div class="flex items-center gap-2">
          <span class="h-3 w-3 shrink-0 rounded-full" [style.background]="dot()" aria-hidden="true"></span>
          <p class="min-w-0 flex-1 truncate text-xs font-semibold text-ink">{{ title() }}</p>
          @if (single(); as a) {
            @if (isMarkup(a) || a.type === 'area') {
              <button type="button" class="icon-btn h-7 w-7" [attr.aria-pressed]="!!cards.forAnnotation(a.id)" aria-label="Flashcard from this" title="Flashcard" (click)="cards.fromAnnotation(a)">
                <fo-icon name="cards" [size]="14" />
              </button>
              <button type="button" class="icon-btn h-7 w-7" aria-label="Quote in notes" title="Quote in notes" (click)="quote(a)">
                <fo-icon name="quote" [size]="14" />
              </button>
            }
            @if (isMarkup(a)) {
              <button type="button" class="icon-btn h-7 w-7" aria-label="Copy text" title="Copy text" (click)="copy(a)">
                <fo-icon name="copy" [size]="14" />
              </button>
            }
            @if (a.type === 'textbox') {
              <button type="button" class="icon-btn h-7 w-7" aria-label="Edit text" title="Edit text (double-click)" (click)="editText(a)">
                <fo-icon name="pencil" [size]="14" />
              </button>
            }
          }
          <button type="button" class="icon-btn h-7 w-7 hover:text-danger" aria-label="Delete" title="Delete (Del)" (click)="remove()">
            <fo-icon name="trash" [size]="14" />
          </button>
          <button type="button" class="icon-btn h-7 w-7" aria-label="Close" title="Close (Esc)" (click)="svc.clearSelection()">
            <fo-icon name="x" [size]="14" />
          </button>
        </div>

        <div class="flex flex-wrap items-center gap-1.5" role="radiogroup" aria-label="Colour">
          @for (c of palette; track c) {
            <button
              type="button"
              role="radio"
              class="swatch h-6 w-6"
              [style.background]="swatch(c)"
              [attr.aria-checked]="allColor() === c"
              [attr.aria-label]="labels[c]"
              [title]="labels[c]"
              (click)="recolor(c)"
            ></button>
          }
          <label class="swatch-custom h-6 w-6" title="Custom colour">
            <span class="sr-only">Custom colour</span>
            <input type="color" [value]="customValue()" (change)="recolorCustom($event)" />
            <fo-icon name="plus" [size]="12" />
          </label>
        </div>

        @if (single(); as a) {
          @if (isMarkup(a)) {
            <div class="segmented" role="radiogroup" aria-label="Style">
              @for (k of kinds; track k.kind) {
                <button type="button" role="radio" [attr.aria-checked]="a.type === k.kind" [attr.aria-label]="k.label" [title]="k.label" (click)="setKind(a, k.kind)">
                  <fo-icon [name]="k.icon" [size]="15" />
                </button>
              }
            </div>
            @if (a.text) {
              <blockquote class="line-clamp-3 border-l-2 pl-2 font-serif text-[13px] leading-snug text-ink-muted" [style.border-color]="dot()">
                {{ a.text }}
              </blockquote>
            }
          }
          @if (a.type === 'stamp') {
            <div class="flex flex-wrap gap-1" role="radiogroup" aria-label="Stamp">
              @for (s of stamps; track s[0]) {
                <button type="button" role="radio" class="chip" [attr.aria-checked]="a.stamp === s[0]" (click)="setStamp(a, s[0])">
                  {{ s[1] }}
                </button>
              }
            </div>
          }
          <label class="flex flex-col gap-1">
            <span class="text-[11px] font-medium text-ink-muted">{{ a.type === 'sticky' ? 'Note' : 'Comment' }}</span>
            <textarea
              #comment
              class="field min-h-20 resize-y py-2 text-sm leading-snug"
              rows="3"
              [placeholder]="a.type === 'sticky' ? 'Write a note…' : 'Add a comment…'"
              [value]="draft()"
              (input)="draft.set(valueOf($event))"
              (blur)="saveText()"
            ></textarea>
          </label>
          <label class="flex flex-col gap-1">
            <span class="text-[11px] font-medium text-ink-muted">Tags</span>
            <input
              class="field h-8 text-sm"
              placeholder="e.g. exam, chapter-3"
              [value]="tagsDraft()"
              (input)="tagsDraft.set(valueOf($event))"
              (blur)="saveTags()"
              (keydown.enter)="saveTags()"
            />
          </label>
        }
      </div>
    }
  `,
})
export class AnnotationPopoverComponent {
  protected readonly svc = inject(AnnotationService);
  private readonly store = inject(AppStore);
  private readonly toast = inject(ToastService);
  protected readonly cards = inject(FlashcardService);
  private readonly notes = inject(NotesService);

  protected quote(a: Annotation): void {
    this.store.ui.setPanelOpen('notesPanel', true);
    this.notes.quote(a);
    this.svc.clearSelection();
  }

  protected readonly width = POPOVER_W;
  protected readonly palette = PALETTE_COLORS;
  protected readonly labels = COLOR_LABELS;
  protected readonly kinds = KINDS;
  protected readonly stamps = Object.entries(STAMP_LABELS) as [StampKind, string][];

  protected readonly pos = signal<{ x: number; y: number } | null>(null);
  private readonly commentEl = viewChild<ElementRef<HTMLTextAreaElement>>('comment');

  protected readonly single = computed(() => {
    const s = this.svc.selected();
    return s.length === 1 ? (s[0] ?? null) : null;
  });
  protected readonly title = computed(() => {
    const s = this.svc.selected();
    const a = s[0];
    if (!a) return '';
    return s.length === 1 ? `${typeLabel(a)} · page ${a.page}` : `${s.length} annotations`;
  });
  protected readonly allColor = computed(() => {
    const s = this.svc.selected();
    const c = s[0]?.color;
    return c && s.every((a) => a.color === c) ? c : null;
  });
  protected readonly dot = computed(() => {
    const a = this.svc.selected()[0];
    return a ? (usesInk(a) ? inkHex(a.color) : markerHex(a.color)) : 'transparent';
  });
  protected readonly customValue = computed(() => {
    const c = this.allColor();
    return c?.startsWith('#') ? c : '#3b82f6';
  });

  /** Comment (or sticky-note text) being edited; reset when the selection changes. */
  protected readonly draft = linkedSignal(() => {
    const a = this.single();
    return a ? (a.type === 'sticky' ? a.text : a.comment) : '';
  });
  protected readonly tagsDraft = linkedSignal(() => this.single()?.tags.join(', ') ?? '');

  private raf = 0;

  constructor() {
    // Follow the selection frame on the page (it moves with scrolling, zoom and turns).
    effect((onCleanup) => {
      if (!this.svc.selection()) {
        this.pos.set(null);
        return;
      }
      const tick = (): void => {
        this.place();
        this.raf = requestAnimationFrame(tick);
      };
      this.raf = requestAnimationFrame(tick);
      onCleanup(() => cancelAnimationFrame(this.raf));
    });
    // A new sticky note or "comment" from the selection toolbar opens with the field focused.
    effect(() => {
      const el = this.commentEl()?.nativeElement;
      if (!el || !this.svc.focusComment()) return;
      untracked(() => {
        this.svc.focusComment.set(false);
        queueMicrotask(() => el.focus());
      });
    });
    inject(DestroyRef).onDestroy(() => cancelAnimationFrame(this.raf));
  }

  private place(): void {
    const frame = document.querySelector<HTMLElement>('[data-annot-frame]');
    if (!frame) {
      if (this.pos()) this.pos.set(null);
      return;
    }
    const r = frame.getBoundingClientRect();
    const h = this.single() ? 330 : 110;
    let x = r.left + r.width / 2 - POPOVER_W / 2;
    x = Math.max(8, Math.min(window.innerWidth - POPOVER_W - 8, x));
    let y = r.bottom + 10;
    if (y + h > window.innerHeight - 8) y = Math.max(8, r.top - h - 10);
    const cur = this.pos();
    if (!cur || Math.abs(cur.x - x) > 0.5 || Math.abs(cur.y - y) > 0.5) this.pos.set({ x, y });
  }

  protected isMarkup = isTextMarkup;

  protected valueOf(e: Event): string {
    return (e.target as HTMLInputElement | HTMLTextAreaElement).value;
  }

  protected swatch(c: AnnotationColor): string {
    const a = this.svc.selected()[0];
    return a && usesInk(a) ? inkHex(c) : markerHex(c);
  }

  protected recolor(color: AnnotationColor): void {
    const s = this.svc.selected();
    this.svc.replace(
      s.map((a) => ({ ...a, color })),
      'Change colour',
    );
  }

  protected recolorCustom(e: Event): void {
    const v = (e.target as HTMLInputElement).value as `#${string}`;
    this.store.annotations.setColor(v);
    this.recolor(v);
  }

  protected setKind(a: Annotation, kind: TextMarkupKind): void {
    if (!isTextMarkup(a) || a.type === kind) return;
    this.svc.replace([{ ...a, type: kind }], 'Change style');
  }

  protected setStamp(a: Annotation, stamp: StampKind): void {
    if (a.type === 'stamp' && a.stamp !== stamp) this.svc.replace([{ ...a, stamp }], 'Change stamp');
  }

  protected saveText(): void {
    const a = this.single();
    if (!a) return;
    const value = this.draft().trim();
    if (a.type === 'sticky') {
      if (a.text !== value) this.svc.replace([{ ...a, text: value }], 'Edit note');
    } else if (a.comment !== value) {
      this.svc.replace([{ ...a, comment: value }], value ? 'Edit comment' : 'Remove comment');
    }
  }

  protected saveTags(): void {
    const a = this.single();
    if (!a) return;
    const tags = [...new Set(this.tagsDraft().split(',').map((t) => t.trim().replace(/^#/, '')).filter(Boolean))];
    if (tags.join('\u0000') !== a.tags.join('\u0000')) this.svc.replace([{ ...a, tags }], 'Edit tags');
  }

  protected editText(a: Annotation): void {
    this.svc.editingText.set(a.id);
  }

  protected async copy(a: Annotation): Promise<void> {
    if (!isTextMarkup(a)) return;
    try {
      await navigator.clipboard.writeText(a.text);
      this.toast.show('Copied', { duration: 1500 });
    } catch {
      this.toast.show('Copying was blocked by the browser', { kind: 'error' });
    }
  }

  protected remove(): void {
    this.svc.remove(this.svc.selected().map((a) => a.id));
  }

  protected onKey(e: KeyboardEvent): void {
    const inField = e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLInputElement;
    if (e.key === 'Escape') {
      e.stopPropagation();
      if (inField) (e.target as HTMLElement).blur();
      this.svc.clearSelection();
      return;
    }
    if (inField) {
      // Typing stays in the field: no reader shortcuts.
      e.stopPropagation();
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) (e.target as HTMLElement).blur();
    }
  }
}

function usesInk(a: Annotation): boolean {
  return a.type === 'underline' || a.type === 'strikeout' || a.type === 'squiggly' || (a.type === 'ink' && a.tool === 'pen') || a.type === 'shape' || a.type === 'textbox' || a.type === 'stamp';
}
