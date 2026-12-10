import { ChangeDetectionStrategy, Component, computed, inject, input, output } from '@angular/core';
import type { Id } from '../../core/models';
import { formatRelative } from '../../core/util/format';
import { DialogService } from '../../shared/services/dialog.service';
import { IconComponent } from '../../shared/ui/icon.component';
import { type MenuEntry, MenuComponent } from '../../shared/ui/menu.component';
import { NotesService } from '../notes.service';

/** Title row of an open note: back, title, pin and a menu (tags, download, delete). */
@Component({
  selector: 'fo-note-header',
  imports: [IconComponent, MenuComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex shrink-0 items-center gap-1 px-2 py-2' },
  template: `
    @if (backLabel()) {
      <button type="button" class="icon-btn" [attr.aria-label]="backLabel()" [title]="backLabel()" (click)="back.emit()">
        <fo-icon name="arrow-left" [size]="17" />
      </button>
    }
    <div class="min-w-0 flex-1 px-1">
      <h2 class="truncate font-serif text-lg leading-tight text-ink">{{ note()?.title || 'Untitled note' }}</h2>
      <p class="truncate text-[11px] text-ink-faint">
        Edited {{ edited() }}
        @for (t of note()?.tags ?? []; track t) {
          <span class="ml-1">#{{ t }}</span>
        }
      </p>
    </div>
    <button type="button" class="icon-btn" [attr.aria-pressed]="note()?.pinned ?? false" aria-label="Pin note" title="Pin to top" (click)="notes.togglePin(noteId())">
      <fo-icon name="pin" [size]="16" />
    </button>
    <fo-menu label="Note actions" [entries]="menu" />
  `,
})
export class NoteHeaderComponent {
  protected readonly notes = inject(NotesService);
  private readonly dialogs = inject(DialogService);

  readonly noteId = input.required<Id>();
  readonly backLabel = input('');
  readonly back = output<void>();

  protected readonly note = computed(() => this.notes.get(this.noteId()));
  protected readonly edited = computed(() => formatRelative(this.note()?.updatedAt ?? Date.now()));

  protected readonly menu = (): MenuEntry[] => [
    { label: 'Edit tags…', icon: 'tag', run: () => void this.editTags() },
    { label: 'Download as Markdown', icon: 'download', run: () => this.download() },
    { kind: 'separator' },
    { label: 'Delete note', icon: 'trash', danger: true, run: () => this.notes.remove(this.noteId()) },
  ];

  private async editTags(): Promise<void> {
    const n = this.note();
    if (!n) return;
    const value = await this.dialogs.prompt({ title: 'Note tags', label: 'Tags, separated by commas', value: n.tags.join(', '), placeholder: 'exam, chapter-2', confirmLabel: 'Save' });
    if (value !== null) this.notes.setTags(n.id, value.split(','));
  }

  private download(): void {
    const n = this.note();
    if (!n) return;
    this.notes.commit(n.id);
    const blob = new Blob([this.notes.content(n.id)], { type: 'text/markdown' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${(n.title || 'note').replace(/[\\/:*?"<>|]+/g, ' ').slice(0, 80)}.md`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
}
