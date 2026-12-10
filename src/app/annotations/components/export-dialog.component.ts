import { ChangeDetectionStrategy, Component, ElementRef, computed, effect, inject, signal, viewChild } from '@angular/core';
import { ReaderController } from '../../reader/reader-controller';
import { ReaderSession } from '../../reader/reader-session';
import { IconComponent, type IconName } from '../../shared/ui/icon.component';
import { AnnotationService } from '../annotation.service';
import { AnnotationExportService, type ExportFormat } from '../export/annotation-export.service';
import { parsePageRange } from '../export/print';

const FORMATS: readonly { id: ExportFormat; icon: IconName; title: string; text: string }[] = [
  { id: 'pdf-annotations', icon: 'file', title: 'PDF with annotations', text: 'Real PDF annotations: other readers can show, edit and remove them.' },
  { id: 'pdf-flatten', icon: 'layers', title: 'Flattened PDF', text: 'Marks are drawn into the pages and look the same everywhere.' },
  { id: 'markdown', icon: 'file-text', title: 'Markdown summary', text: 'Highlights, comments and notes by chapter, for your notes app.' },
  { id: 'print', icon: 'printer', title: 'Print', text: 'Pages with your marks, in normal colours.' },
];

type PrintRange = 'current' | 'chapter' | 'annotated' | 'all' | 'custom';

/** Choose how to export or print the book's annotations. */
@Component({
  selector: 'fo-export-dialog',
  imports: [IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <dialog #dlg class="modal w-[min(94vw,32rem)]" aria-labelledby="export-title" (close)="exp.dialogOpen.set(false)">
      <form method="dialog" class="flex flex-col gap-4 p-6" (submit)="$event.preventDefault(); go()">
        <div>
          <h2 id="export-title" class="font-serif text-xl text-ink">Export annotations</h2>
          <p class="mt-1 text-sm text-ink-muted">{{ count() }} {{ count() === 1 ? 'annotation' : 'annotations' }} in “{{ ctrl.book()?.title }}”.</p>
        </div>

        <div class="grid gap-2 sm:grid-cols-2" role="radiogroup" aria-label="Format">
          @for (f of formats; track f.id) {
            <label class="export-choice" [class.selected]="format() === f.id">
              <input type="radio" name="fmt" class="sr-only" [value]="f.id" [checked]="format() === f.id" (change)="format.set(f.id)" />
              <span class="flex items-center gap-2 text-sm font-medium text-ink"><fo-icon [name]="f.icon" [size]="16" /> {{ f.title }}</span>
              <span class="text-xs leading-snug text-ink-muted">{{ f.text }}</span>
            </label>
          }
        </div>

        @if (format() === 'print') {
          <fieldset class="flex flex-col gap-2">
            <legend class="mb-1 text-xs font-medium text-ink-muted">Pages</legend>
            <div class="flex flex-wrap gap-1.5">
              @for (r of ranges(); track r.id) {
                <button type="button" class="chip" [attr.aria-pressed]="range() === r.id" (click)="range.set(r.id)">{{ r.label }}</button>
              }
            </div>
            @if (range() === 'custom') {
              <input class="field h-9" placeholder="e.g. 1-5, 8, 12-" [value]="custom()" (input)="custom.set(valueOf($event))" aria-label="Page range" />
            }
            <p class="text-xs text-ink-muted">{{ printPages().length }} {{ printPages().length === 1 ? 'page' : 'pages' }}@if (printPages().length > 150) { · large jobs take a while to prepare}</p>
          </fieldset>
        }

        @if (encrypted() && (format() === 'pdf-annotations' || format() === 'pdf-flatten')) {
          <p class="rounded-lg bg-surface-sunken px-3 py-2 text-xs text-ink-muted">
            This PDF is password-protected, so it can't be rewritten here. Choose Markdown or Print instead.
          </p>
        }

        <div class="mt-1 flex items-center justify-end gap-2">
          @if (exp.busy(); as msg) {
            <span class="mr-auto text-xs text-ink-muted" aria-live="polite">{{ msg }}</span>
            <button type="button" class="btn-secondary" (click)="exp.cancel()">Stop</button>
          } @else {
            <button type="button" class="btn-secondary" (click)="close()">Cancel</button>
          }
          <button type="submit" class="btn-primary" [disabled]="!!exp.busy() || !canGo()">
            <fo-icon [name]="format() === 'print' ? 'printer' : 'download'" [size]="16" />
            {{ format() === 'print' ? 'Print' : 'Export' }}
          </button>
        </div>
      </form>
    </dialog>
  `,
})
export class ExportDialogComponent {
  protected readonly exp = inject(AnnotationExportService);
  protected readonly ctrl = inject(ReaderController);
  private readonly session = inject(ReaderSession);
  private readonly svc = inject(AnnotationService);
  private readonly dlg = viewChild.required<ElementRef<HTMLDialogElement>>('dlg');

  protected readonly formats = FORMATS;
  protected readonly format = signal<ExportFormat>('pdf-annotations');
  protected readonly range = signal<PrintRange>('current');
  protected readonly custom = signal('');

  private readonly annotations = computed(() => this.svc.forBook(this.ctrl.bookId()));
  protected readonly count = computed(() => this.annotations().length);
  protected readonly encrypted = computed(() => !!this.ctrl.book()?.pdf.encrypted);

  protected readonly ranges = computed(() => {
    const chapter = this.session.chapterAt(this.ctrl.page());
    return [
      { id: 'current' as const, label: 'This page' + (this.ctrl.visible().length > 1 ? ' spread' : '') },
      ...(chapter ? [{ id: 'chapter' as const, label: 'This chapter' }] : []),
      { id: 'annotated' as const, label: 'Annotated pages' },
      { id: 'all' as const, label: 'All' },
      { id: 'custom' as const, label: 'Custom…' },
    ];
  });

  protected readonly printPages = computed(() => {
    const n = this.session.numPages();
    switch (this.range()) {
      case 'current':
        return [...this.ctrl.visible()];
      case 'chapter': {
        const r = this.session.chapterRange(this.ctrl.page());
        return r ? Array.from({ length: r.end - r.start + 1 }, (_, i) => r.start + i) : [this.ctrl.page()];
      }
      case 'annotated':
        return [...new Set(this.annotations().map((a) => a.page))].sort((a, b) => a - b);
      case 'all':
        return Array.from({ length: n }, (_, i) => i + 1);
      case 'custom':
        return parsePageRange(this.custom(), n);
    }
  });

  protected readonly canGo = computed(() => {
    const f = this.format();
    if (f === 'print') return this.printPages().length > 0;
    if ((f === 'pdf-annotations' || f === 'pdf-flatten') && this.encrypted()) return false;
    return true;
  });

  constructor() {
    effect(() => {
      const el = this.dlg().nativeElement;
      if (this.exp.dialogOpen() && !el.open) el.showModal();
      else if (!this.exp.dialogOpen() && el.open) el.close();
    });
  }

  protected valueOf(e: Event): string {
    return (e.target as HTMLInputElement).value;
  }

  protected close(): void {
    this.exp.dialogOpen.set(false);
  }

  protected async go(): Promise<void> {
    if (!this.canGo()) return;
    const format = this.format();
    // Printing needs the dialog out of the way (and of the printout).
    if (format === 'print') this.close();
    const ok = await this.exp.run(format, this.printPages());
    if (ok) this.close();
  }
}
