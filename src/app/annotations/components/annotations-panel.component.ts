import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import type { Annotation, AnnotationColor, Id } from '../../core/models';
import { ReaderController } from '../../reader/reader-controller';
import { IconComponent } from '../../shared/ui/icon.component';
import { COLOR_LABELS, PALETTE_COLORS, inkHex, markerHex } from '../annotation-colors';
import { AnnotationService, annotationText, isTextMarkup, typeLabel } from '../annotation.service';
import { AnnotationExportService } from '../export/annotation-export.service';
import { startAnnotationDrag } from '../../notes/note-drag';
import { NotesService } from '../../notes/notes.service';

type Filter = 'all' | 'text' | 'notes' | 'drawings';

/** Sidebar list of the book's annotations: filter, search, jump, delete, export. */
@Component({
  selector: 'fo-annotations-panel',
  imports: [IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex h-full min-h-0 flex-col' },
  template: `
    <div class="flex flex-col gap-2 border-b border-line p-3">
      <div class="flex items-center gap-2">
        <p class="flex-1 text-xs text-ink-muted">{{ all().length }} {{ all().length === 1 ? 'annotation' : 'annotations' }}</p>
        <button type="button" class="btn-ghost h-7 px-2 text-xs" [disabled]="!all().length" (click)="exp.open()">
          <fo-icon name="download" [size]="14" /> Export
        </button>
      </div>
      <input class="field h-8 text-sm" type="search" placeholder="Search annotations" aria-label="Search annotations" [value]="query()" (input)="query.set(valueOf($event))" (keydown)="$event.stopPropagation()" />
      <div class="flex flex-wrap gap-1">
        @for (f of filters; track f.id) {
          <button type="button" class="chip" [attr.aria-pressed]="filter() === f.id" (click)="filter.set(f.id)">{{ f.label }}</button>
        }
      </div>
      <div class="flex flex-wrap gap-1.5" role="group" aria-label="Filter by colour">
        @for (c of palette; track c) {
          <button type="button" class="swatch h-4 w-4" [style.background]="marker(c)" [attr.aria-pressed]="color() === c" [attr.aria-label]="'Only ' + labels[c].toLowerCase()" (click)="color.set(color() === c ? null : c)"></button>
        }
      </div>
    </div>
    <ul class="min-h-0 flex-1 overflow-y-auto p-2" aria-label="Annotations">
      @for (a of shown(); track a.id) {
        <li>
          <div
            class="annot-item group"
            draggable="true"
            title="Drag into a note to quote it"
            (dragstart)="drag($event, a)"
          >
            <button type="button" class="flex min-w-0 flex-1 gap-2 text-left outline-none" [attr.aria-current]="svc.isSelected(a.id) ? 'true' : null" (click)="open(a)">
              <span class="mt-0.5 w-1 shrink-0 self-stretch rounded-full" [style.background]="dot(a)" aria-hidden="true"></span>
              <span class="block min-w-0 flex-1">
                <span class="flex items-center gap-1.5 text-[11px] text-ink-faint">
                  <span>{{ kind(a) }}</span><span aria-hidden="true">·</span><span class="tabular-nums">p. {{ a.page }}</span>
                </span>
                @if (text(a); as t) {
                  <span class="mt-0.5 line-clamp-3 font-serif text-[13px] leading-snug text-ink" [class.line-through]="a.type === 'strikeout'">{{ t }}</span>
                }
                @if (a.comment) {
                  <span class="mt-1 line-clamp-2 text-xs text-ink-muted"><fo-icon name="message" [size]="11" /> {{ a.comment }}</span>
                }
                @if (a.tags.length) {
                  <span class="mt-1 block truncate text-[11px] text-accent">{{ tagLine(a) }}</span>
                }
              </span>
            </button>
            <button type="button" class="icon-btn h-7 w-7 opacity-0 group-hover:opacity-100 focus-visible:opacity-100" aria-label="Delete annotation" (click)="remove(a.id)">
              <fo-icon name="trash" [size]="13" />
            </button>
          </div>
        </li>
      } @empty {
        <li class="flex flex-col items-center gap-2 px-4 py-10 text-center text-sm text-ink-muted">
          <fo-icon name="highlighter" [size]="22" class="text-ink-faint" />
          @if (all().length) {
            Nothing matches these filters.
          } @else {
            Select text to highlight it, or press A for drawing tools.
          }
        </li>
      }
    </ul>
  `,
})
export class AnnotationsPanelComponent {
  protected readonly svc = inject(AnnotationService);
  protected readonly exp = inject(AnnotationExportService);
  private readonly ctrl = inject(ReaderController);
  private readonly notes = inject(NotesService);

  protected drag(e: DragEvent, a: Annotation): void {
    startAnnotationDrag(e, a, this.notes.quoteFor(a));
  }

  protected readonly palette = PALETTE_COLORS;
  protected readonly labels = COLOR_LABELS;
  protected readonly filters: readonly { id: Filter; label: string }[] = [
    { id: 'all', label: 'All' },
    { id: 'text', label: 'Highlights' },
    { id: 'notes', label: 'Notes' },
    { id: 'drawings', label: 'Drawings' },
  ];
  protected readonly filter = signal<Filter>('all');
  protected readonly color = signal<AnnotationColor | null>(null);
  protected readonly query = signal('');

  protected readonly all = computed(() => this.svc.forBook(this.ctrl.bookId()));
  protected readonly shown = computed(() => {
    const q = this.query().trim().toLowerCase();
    const f = this.filter();
    const c = this.color();
    return this.all().filter((a) => {
      if (c && a.color !== c) return false;
      if (f === 'text' && !isTextMarkup(a) && a.type !== 'area') return false;
      if (f === 'notes' && !(a.comment || a.type === 'sticky' || a.type === 'textbox')) return false;
      if (f === 'drawings' && !(a.type === 'ink' || a.type === 'shape' || a.type === 'stamp')) return false;
      if (q && !`${annotationText(a)} ${a.comment} ${a.tags.join(' ')}`.toLowerCase().includes(q)) return false;
      return true;
    });
  });

  protected valueOf(e: Event): string {
    return (e.target as HTMLInputElement).value;
  }

  protected kind = typeLabel;
  protected text = annotationText;

  protected tagLine(a: Annotation): string {
    return a.tags.map((t) => '#' + t).join(' ');
  }

  protected marker(c: AnnotationColor): string {
    return markerHex(c);
  }

  protected dot(a: Annotation): string {
    return isTextMarkup(a) && a.type === 'highlight' ? markerHex(a.color) : inkHex(a.color);
  }

  protected open(a: Annotation): void {
    if (!this.ctrl.visible().includes(a.page)) this.ctrl.goTo(a.page, { push: true });
    this.svc.select(a.bookId, [a.id]);
  }

  protected remove(id: Id): void {
    this.svc.remove([id]);
  }
}
