import { ChangeDetectionStrategy, Component, inject, input, output } from '@angular/core';
import type { Id } from '../../core/models';
import { AppStore } from '../../core/store/app-store';
import { formatRelative } from '../../core/util/format';
import { IconComponent } from '../../shared/ui/icon.component';
import type { NoteHit } from '../notes.service';

/** Notes as a list: title, snippet, date; optionally the book each belongs to. */
@Component({
  selector: 'fo-note-list',
  imports: [IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block' },
  template: `
    <ul class="flex flex-col gap-1 p-2" role="list">
      @for (h of hits(); track h.note.id) {
        <li>
          <button type="button" class="note-row" [attr.aria-current]="h.note.id === activeId() ? 'true' : null" (click)="opened.emit(h.note.id)">
            <span class="flex items-center gap-1.5">
              @if (h.note.pinned) {
                <fo-icon name="pin" [size]="13" class="shrink-0 text-accent" label="Pinned" />
              }
              <span class="truncate font-medium text-ink">{{ h.note.title || 'Untitled note' }}</span>
            </span>
            @if (h.snippet) {
              <span class="line-clamp-2 text-xs leading-relaxed text-ink-muted">{{ h.snippet }}</span>
            }
            <span class="flex items-center gap-2 text-[11px] text-ink-faint">
              <span>{{ when(h.note.updatedAt) }}</span>
              @if (showBook()) {
                <span class="truncate">· {{ bookTitle(h.note.bookId) }}</span>
              }
              @for (t of h.note.tags; track t) {
                <span>#{{ t }}</span>
              }
            </span>
          </button>
        </li>
      }
    </ul>
  `,
  styles: `
    .note-row {
      display: flex;
      width: 100%;
      flex-direction: column;
      gap: 0.25rem;
      border-radius: 0.625rem;
      padding: 0.625rem 0.75rem;
      text-align: left;
      font-size: 0.875rem;
      transition: background-color 150ms;
    }
    .note-row:hover {
      background: var(--surface-sunken);
    }
    .note-row[aria-current='true'] {
      background: var(--accent-soft);
    }
  `,
})
export class NoteListComponent {
  private readonly store = inject(AppStore);
  readonly hits = input.required<readonly NoteHit[]>();
  readonly activeId = input<Id | null>(null);
  readonly showBook = input(false);
  readonly opened = output<Id>();

  protected when(ts: number): string {
    return formatRelative(ts);
  }

  protected bookTitle(bookId: Id | null): string {
    return bookId ? (this.store.library.book(bookId)?.title ?? 'Removed book') : 'Global notes';
  }
}
