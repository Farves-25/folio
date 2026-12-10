import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { AppStore } from '../../core/store/app-store';
import { formatRelative } from '../../core/util/format';
import { DialogService } from '../../shared/services/dialog.service';
import { IconComponent } from '../../shared/ui/icon.component';
import { ReaderController } from '../reader-controller';

@Component({
  selector: 'fo-bookmarks-panel',
  imports: [IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex h-full flex-col' },
  template: `
    <div class="border-b border-line px-3 py-2.5">
      <button type="button" class="btn-secondary w-full" (click)="ctrl.toggleBookmark()">
        <fo-icon [name]="ctrl.isBookmarked() ? 'bookmark' : 'bookmark-plus'" [size]="16" [filled]="ctrl.isBookmarked()" />
        {{ ctrl.isBookmarked() ? 'Remove bookmark here' : 'Bookmark this page' }}
      </button>
    </div>
    @if (ctrl.bookmarks().length === 0) {
      <div class="flex flex-1 flex-col items-center gap-2 px-6 py-12 text-center">
        <fo-icon name="bookmark" [size]="28" class="text-ink-faint" />
        <p class="text-sm font-medium text-ink">No bookmarks yet</p>
        <p class="text-xs leading-relaxed text-ink-muted">Press <kbd class="kbd">B</kbd> to mark the page you're on.</p>
      </div>
    } @else {
      <ul class="flex-1 overflow-y-auto p-2" role="list">
        @for (b of ctrl.bookmarks(); track b.id) {
          <li class="group flex items-center gap-1 rounded-lg hover:bg-surface-sunken" [class.bg-accent-soft]="ctrl.visible().includes(b.page)">
            <button type="button" class="flex min-w-0 flex-1 items-center gap-3 px-2.5 py-2 text-left" (click)="ctrl.goTo(b.page, { push: true })">
              <span class="w-8 shrink-0 text-right font-serif text-base text-ink-muted tabular-nums">{{ b.page }}</span>
              <span class="min-w-0 flex-1">
                <span class="block truncate text-[13px] text-ink">{{ b.label }}</span>
                <span class="block text-[11px] text-ink-faint">{{ relative(b.createdAt) }}</span>
              </span>
            </button>
            <button type="button" class="icon-btn h-7 w-7 opacity-0 group-hover:opacity-100 focus-visible:opacity-100" [attr.aria-label]="'Rename bookmark ' + b.label" (click)="rename(b.id, b.label)">
              <fo-icon name="pencil" [size]="14" />
            </button>
            <button type="button" class="icon-btn mr-1 h-7 w-7 opacity-0 group-hover:opacity-100 focus-visible:opacity-100" [attr.aria-label]="'Remove bookmark ' + b.label" (click)="remove(b.page)">
              <fo-icon name="x" [size]="14" />
            </button>
          </li>
        }
      </ul>
    }
  `,
})
export class BookmarksPanelComponent {
  protected readonly ctrl = inject(ReaderController);
  private readonly store = inject(AppStore);
  private readonly dialogs = inject(DialogService);

  protected relative(at: number): string {
    return formatRelative(at);
  }

  protected async rename(id: string, label: string): Promise<void> {
    const next = await this.dialogs.prompt({ title: 'Rename bookmark', label: 'Label', value: label, confirmLabel: 'Save' });
    if (next?.trim()) this.store.reader.renameBookmark(this.ctrl.bookId(), id, next.trim());
  }

  protected remove(page: number): void {
    this.store.reader.toggleBookmark(this.ctrl.bookId(), page);
  }
}
