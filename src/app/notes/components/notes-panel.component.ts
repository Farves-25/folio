import { ChangeDetectionStrategy, Component, computed, inject, input, output, signal } from '@angular/core';
import type { Id } from '../../core/models';
import { IconComponent } from '../../shared/ui/icon.component';
import { ANNOTATION_DRAG_TYPE } from '../note-drag';
import { GLOBAL, type NotebookKey, NotesService } from '../notes.service';
import { NoteEditorComponent } from './note-editor.component';
import { NoteHeaderComponent } from './note-header.component';
import { NoteListComponent } from './note-list.component';

/**
 * Notes beside the book: this book's notebook or the global one, a list,
 * and the editor. Highlights dropped on the list start a new note.
 */
@Component({
  selector: 'fo-notes-panel',
  imports: [IconComponent, NoteEditorComponent, NoteHeaderComponent, NoteListComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex h-full min-h-0 flex-col' },
  template: `
    <div class="flex h-12 shrink-0 items-center gap-2 border-b border-line pr-1.5 pl-4">
      <h2 class="eyebrow flex-1">Notes</h2>
      <div class="segmented" role="radiogroup" aria-label="Notebook">
        <button type="button" role="radio" [attr.aria-checked]="scope() === 'book'" (click)="scope.set('book')">This book</button>
        <button type="button" role="radio" [attr.aria-checked]="scope() === 'global'" (click)="scope.set('global')">Global</button>
      </div>
      <button type="button" class="icon-btn" aria-label="New note" title="New note" (click)="create()">
        <fo-icon name="plus" [size]="17" />
      </button>
      <button type="button" class="icon-btn" aria-label="Close notes" title="Close notes (Shift+N)" (click)="closed.emit()">
        <fo-icon name="x" [size]="17" />
      </button>
    </div>

    @if (activeId(); as id) {
      <fo-note-header [noteId]="id" backLabel="All notes" (back)="notes.open(notebook(), null)" />
      <fo-note-editor [noteId]="id" [autofocus]="true" />
    } @else {
      <div
        class="relative min-h-0 flex-1 overflow-y-auto"
        [class.drop-ready]="dropping()"
        (dragover)="onDragOver($event)"
        (dragleave)="dropping.set(false)"
        (drop)="onDrop($event)"
      >
        @if (notes.notes(notebook()).length) {
          <div class="px-3 pt-3">
            <label class="sr-only" for="notes-panel-search">Search these notes</label>
            <input id="notes-panel-search" class="field h-8" placeholder="Search these notes" [value]="query()" (input)="query.set(valueOf($event))" />
          </div>
          <fo-note-list [hits]="hits()" (opened)="notes.open(notebook(), $event)" />
          @if (!hits().length) {
            <p class="px-5 py-6 text-center text-sm text-ink-muted">No notes match “{{ query() }}”.</p>
          }
        } @else {
          <div class="flex flex-col items-center gap-3 px-8 py-14 text-center">
            <span class="flex h-12 w-12 items-center justify-center rounded-full bg-accent-soft text-accent"><fo-icon name="notebook" [size]="22" /></span>
            <p class="font-serif text-lg text-ink">{{ scope() === 'book' ? 'No notes for this book yet' : 'No global notes yet' }}</p>
            <p class="text-sm leading-relaxed text-ink-muted">Write in Markdown with math and checklists. Drag a highlight here, or use “Quote in note” on it, to quote it with a link back to its page.</p>
            <button type="button" class="btn-primary mt-1" (click)="create()"><fo-icon name="plus" [size]="16" /> New note</button>
          </div>
        }
      </div>
    }
  `,
  styles: `
    .drop-ready {
      outline: 2px dashed var(--accent);
      outline-offset: -6px;
      background: var(--accent-soft);
    }
  `,
})
export class NotesPanelComponent {
  protected readonly notes = inject(NotesService);

  readonly bookId = input.required<Id>();
  readonly closed = output<void>();

  protected readonly scope = signal<'book' | 'global'>('book');
  protected readonly query = signal('');
  protected readonly dropping = signal(false);
  protected readonly notebook = computed<NotebookKey>(() => (this.scope() === 'book' ? this.bookId() : GLOBAL));
  protected readonly activeId = computed(() => this.notes.activeId(this.notebook()));
  protected readonly hits = computed(() => this.notes.search(this.query(), this.notebook()));

  protected create(): void {
    this.notes.create(this.notebook());
  }

  protected valueOf(e: Event): string {
    return e.target instanceof HTMLInputElement ? e.target.value : '';
  }

  protected onDragOver(e: DragEvent): void {
    if (!e.dataTransfer?.types.includes(ANNOTATION_DRAG_TYPE)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    this.dropping.set(true);
  }

  protected onDrop(e: DragEvent): void {
    this.dropping.set(false);
    const text = e.dataTransfer?.getData('text/plain');
    if (!e.dataTransfer?.types.includes(ANNOTATION_DRAG_TYPE) || !text) return;
    e.preventDefault();
    this.notes.create(this.notebook(), text.trim() + '\n');
  }
}
