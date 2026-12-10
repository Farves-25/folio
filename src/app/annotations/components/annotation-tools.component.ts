import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import type { AnnotationColor, AnnotationToolId, ShapeKind, StampKind } from '../../core/models';
import { AppStore } from '../../core/store/app-store';
import { ReaderController } from '../../reader/reader-controller';
import { ReaderChrome } from '../../reader/services/reader-chrome.service';
import { IconComponent, type IconName } from '../../shared/ui/icon.component';
import { COLOR_LABELS, PALETTE_COLORS, inkHex, markerHex } from '../annotation-colors';
import { AnnotationService } from '../annotation.service';
import { STAMP_LABELS } from '../geometry';

interface ToolDef {
  readonly id: AnnotationToolId;
  readonly icon: IconName;
  readonly label: string;
  readonly key?: string;
}

export const TOOLS: readonly (ToolDef | 'sep')[] = [
  { id: 'select', icon: 'mouse-pointer', label: 'Select', key: 'V' },
  'sep',
  { id: 'highlight', icon: 'highlighter', label: 'Highlight text', key: 'H' },
  { id: 'underline', icon: 'underline', label: 'Underline text', key: 'U' },
  { id: 'strikeout', icon: 'strikethrough', label: 'Strike through text' },
  { id: 'squiggly', icon: 'squiggle', label: 'Squiggly underline' },
  'sep',
  { id: 'pen', icon: 'pen', label: 'Pen', key: 'I' },
  { id: 'highlighter', icon: 'brush', label: 'Marker', key: 'Shift+H' },
  { id: 'eraser', icon: 'eraser', label: 'Eraser', key: 'E' },
  { id: 'lasso', icon: 'lasso', label: 'Lasso select', key: 'L' },
  'sep',
  { id: 'shape', icon: 'shapes', label: 'Shapes', key: 'R' },
  { id: 'textbox', icon: 'type', label: 'Text box', key: 'T' },
  { id: 'sticky', icon: 'sticky-note', label: 'Sticky note', key: 'N' },
  { id: 'stamp', icon: 'stamp', label: 'Stamp', key: 'S' },
  { id: 'area', icon: 'scan', label: 'Area highlight (images, scans)', key: 'Shift+A' },
];

const SHAPES: readonly { id: ShapeKind; icon: IconName; label: string }[] = [
  { id: 'rect', icon: 'square', label: 'Rectangle' },
  { id: 'ellipse', icon: 'circle', label: 'Ellipse' },
  { id: 'line', icon: 'minus', label: 'Line' },
  { id: 'arrow', icon: 'arrow-up-right', label: 'Arrow' },
];

const STAMPS = Object.entries(STAMP_LABELS) as [StampKind, string][];

/** Floating rail of annotation tools, with the options of the active tool beside it. */
@Component({
  selector: 'fo-annotation-tools',
  imports: [IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'annot-rail-host pointer-events-none absolute z-20' },
  template: `
    <div class="annot-rail pointer-events-auto" role="toolbar" aria-label="Annotation tools" aria-orientation="vertical">
      @for (t of tools; track $index) {
        @if (t === 'sep') {
          <span class="annot-rail-sep" aria-hidden="true"></span>
        } @else {
          <button
            type="button"
            class="icon-btn h-9 w-9 shrink-0"
            [attr.aria-pressed]="tool().active === t.id"
            [attr.aria-label]="t.label"
            [title]="t.key ? t.label + ' (' + t.key + ')' : t.label"
            (click)="pick(t.id)"
          >
            <fo-icon [name]="t.icon" [size]="17" />
          </button>
        }
      }
      <span class="annot-rail-sep" aria-hidden="true"></span>
      <button type="button" class="icon-btn h-9 w-9 shrink-0" aria-label="Undo" title="Undo (Ctrl+Z)" [disabled]="!canUndo()" (click)="svc.undo(ctrl.bookId())">
        <fo-icon name="undo" [size]="17" />
      </button>
      <button type="button" class="icon-btn h-9 w-9 shrink-0" aria-label="Redo" title="Redo (Ctrl+Shift+Z)" [disabled]="!canRedo()" (click)="svc.redo(ctrl.bookId())">
        <fo-icon name="redo" [size]="17" />
      </button>
      <span class="annot-rail-sep" aria-hidden="true"></span>
      <button type="button" class="icon-btn h-9 w-9 shrink-0" aria-label="Close annotation tools" title="Close (A)" (click)="close()">
        <fo-icon name="x" [size]="17" />
      </button>
    </div>

    @if (hasOptions()) {
      <div class="annot-options pointer-events-auto" role="group" [attr.aria-label]="activeLabel() + ' options'">
        <p class="text-[11px] font-semibold tracking-wider text-ink-faint uppercase">{{ activeLabel() }}</p>

        @if (tool().active === 'shape') {
          <div class="segmented" role="radiogroup" aria-label="Shape">
            @for (s of shapes; track s.id) {
              <button type="button" role="radio" [attr.aria-checked]="tool().shape === s.id" [attr.aria-label]="s.label" [title]="s.label" (click)="store.annotations.setShape(s.id)">
                <fo-icon [name]="s.icon" [size]="15" />
              </button>
            }
          </div>
        }

        @if (tool().active === 'stamp') {
          <div class="flex flex-col gap-1" role="radiogroup" aria-label="Stamp">
            @for (s of stamps; track s[0]) {
              <button
                type="button"
                role="radio"
                class="stamp-choice"
                [attr.aria-checked]="tool().stamp === s[0]"
                [style.color]="ink()"
                [style.border-color]="tool().stamp === s[0] ? ink() : 'transparent'"
                (click)="store.annotations.setStamp(s[0])"
              >
                {{ s[1] }}
              </button>
            }
          </div>
        }

        @if (hasColor()) {
          <div class="grid grid-cols-4 gap-1.5" role="radiogroup" aria-label="Colour">
            @for (c of palette; track c) {
              <button
                type="button"
                role="radio"
                class="swatch"
                [style.background]="swatchColor(c)"
                [attr.aria-checked]="tool().color === c"
                [attr.aria-label]="labels[c]"
                [title]="labels[c]"
                (click)="store.annotations.setColor(c)"
              ></button>
            }
          </div>
          <div class="flex items-center gap-1.5">
            @for (c of tool().recentColors; track c) {
              <button
                type="button"
                class="swatch h-5 w-5"
                [style.background]="c"
                [attr.aria-pressed]="tool().color === c"
                [attr.aria-label]="'Custom colour ' + c"
                (click)="store.annotations.setColor(c)"
              ></button>
            }
            <label class="swatch-custom" title="Custom colour">
              <span class="sr-only">Custom colour</span>
              <input type="color" [value]="ink()" (change)="customColor($event)" />
              <fo-icon name="plus" [size]="12" />
            </label>
          </div>
        }

        @if (sizeRange(); as r) {
          <label class="flex flex-col gap-1 text-xs text-ink-muted">
            <span class="flex justify-between"><span>Size</span><span class="tabular-nums">{{ r.value }} pt</span></span>
            <input type="range" class="w-full accent-[var(--accent)]" [min]="r.min" [max]="r.max" [step]="r.step" [value]="r.value" (input)="setSize($event)" (keydown)="$event.stopPropagation()" />
          </label>
        }

        @if (hasOpacity()) {
          <label class="flex flex-col gap-1 text-xs text-ink-muted">
            <span class="flex justify-between"><span>Opacity</span><span class="tabular-nums">{{ opacityPct() }}%</span></span>
            <input type="range" class="w-full accent-[var(--accent)]" min="0.1" max="1" step="0.05" [value]="tool().opacity" (input)="setOpacity($event)" (keydown)="$event.stopPropagation()" />
          </label>
        }

        @if (hint(); as h) {
          <p class="text-[11px] leading-snug text-ink-faint">{{ h }}</p>
        }
      </div>
    }
  `,
})
export class AnnotationToolsComponent {
  protected readonly store = inject(AppStore);
  protected readonly svc = inject(AnnotationService);
  protected readonly ctrl = inject(ReaderController);
  private readonly chrome = inject(ReaderChrome);

  protected readonly tools = TOOLS;
  protected readonly shapes = SHAPES;
  protected readonly stamps = STAMPS;
  protected readonly palette = PALETTE_COLORS;
  protected readonly labels = COLOR_LABELS;

  protected readonly tool = this.store.annotations.tool;
  protected readonly canUndo = computed(() => this.svc.canUndo(this.ctrl.bookId()));
  protected readonly canRedo = computed(() => this.svc.canRedo(this.ctrl.bookId()));
  protected readonly ink = computed(() => inkHex(this.tool().color));
  protected readonly opacityPct = computed(() => Math.round(this.tool().opacity * 100));

  protected readonly activeLabel = computed(() => {
    const def = TOOLS.find((t): t is ToolDef => t !== 'sep' && t.id === this.tool().active);
    return def?.label ?? '';
  });
  protected readonly hasColor = computed(() => !['select', 'eraser', 'lasso'].includes(this.tool().active));
  protected readonly hasOpacity = computed(() => ['pen', 'highlighter', 'shape', 'area', 'highlight'].includes(this.tool().active));
  protected readonly hasOptions = computed(() => this.tool().active !== 'select');

  protected readonly sizeRange = computed(() => {
    const t = this.tool();
    if (t.active === 'pen' || t.active === 'shape') return { min: 0.5, max: 24, step: 0.5, value: t.penSize };
    if (t.active === 'highlighter') return { min: 4, max: 48, step: 1, value: t.highlighterSize };
    return null;
  });

  protected readonly hint = computed(() => {
    switch (this.tool().active) {
      case 'highlight':
      case 'underline':
      case 'strikeout':
      case 'squiggly':
        return 'Select text to apply. Hold Alt to select without marking.';
      case 'eraser':
        return 'Drag over marks to erase them.';
      case 'lasso':
        return 'Draw around marks to select, then drag to move.';
      case 'textbox':
        return 'Click or drag a box, then type.';
      case 'area':
        return 'Drag over a figure or a scanned page.';
      default:
        return null;
    }
  });

  protected pick(id: AnnotationToolId): void {
    this.store.annotations.setTool(this.tool().active === id && id !== 'select' ? 'select' : id);
    if (id !== 'select') this.svc.clearSelection();
  }

  protected close(): void {
    this.store.annotations.setTool('select');
    this.chrome.toolsOpen.set(false);
  }

  protected swatchColor(c: AnnotationColor): string {
    return ['pen', 'shape', 'textbox', 'stamp', 'underline', 'strikeout', 'squiggly'].includes(this.tool().active) ? inkHex(c) : markerHex(c);
  }

  protected customColor(e: Event): void {
    const v = (e.target as HTMLInputElement).value as `#${string}`;
    this.store.annotations.setColor(v);
  }

  protected setSize(e: Event): void {
    const v = Number((e.target as HTMLInputElement).value);
    if (this.tool().active === 'highlighter') this.store.annotations.setHighlighterSize(v);
    else this.store.annotations.setPenSize(v);
  }

  protected setOpacity(e: Event): void {
    this.store.annotations.setOpacity(Number((e.target as HTMLInputElement).value));
  }
}

