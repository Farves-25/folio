import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { Book, Collection } from '../../core/models';
import { formatBytes, formatDate, formatRelative } from '../../core/util/format';
import { IconComponent } from '../../shared/ui/icon.component';
import { MenuComponent } from '../../shared/ui/menu.component';
import { type BookMenuActions, bookMenu } from './book-menu';
import { BookCoverComponent } from './book-cover.component';

@Component({
  selector: 'fo-book-row',
  imports: [RouterLink, BookCoverComponent, IconComponent, MenuComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'group flex items-center gap-4 rounded-xl px-3 py-2.5 transition-colors hover:bg-surface-sunken', role: 'listitem' },
  template: `
    <a
      [routerLink]="['/read', book().id]"
      class="flex min-w-0 flex-1 items-center gap-4"
      draggable="true"
      (dragstart)="onDragStart($event)"
    >
      <fo-book-cover class="w-10 shrink-0" [book]="book()" [compact]="true" />
      <div class="min-w-0 flex-1">
        <div class="truncate font-serif text-[15px] font-medium text-ink group-hover:text-accent">{{ book().title }}</div>
        <div class="truncate text-xs text-ink-muted">
          {{ book().author || 'Unknown author' }}
          @for (tag of book().tags; track tag) {
            <span class="ml-1.5 text-ink-faint">#{{ tag }}</span>
          }
        </div>
      </div>
    </a>
    <div class="hidden w-36 shrink-0 md:block" [attr.aria-label]="book().progress.percent + '% read'">
      <div class="h-1 overflow-hidden rounded-full bg-line">
        <div class="h-full rounded-full bg-accent" [style.width.%]="book().progress.percent"></div>
      </div>
      <div class="mt-1 text-[11px] text-ink-faint">
        @if (book().pdf.encrypted) {
          Locked
        } @else {
          {{ book().progress.finishedAt ? 'Finished' : book().progress.percent + '%' }} · {{ book().pageCount }} pp
        }
      </div>
    </div>
    <div class="hidden w-16 shrink-0 text-right text-xs text-ink-muted tabular-nums lg:block">
      {{ annotationCount() }}
      <span class="sr-only">annotations</span>
    </div>
    <div class="hidden w-28 shrink-0 text-xs text-ink-muted lg:block">{{ lastOpened() }}</div>
    <div class="hidden w-28 shrink-0 text-xs text-ink-muted xl:block">{{ added() }}</div>
    <div class="hidden w-20 shrink-0 text-right text-xs text-ink-faint tabular-nums xl:block">{{ size() }}</div>
    <button
      type="button"
      class="icon-btn h-8 w-8"
      [class.text-accent]="book().favorite"
      [attr.aria-pressed]="book().favorite"
      [attr.aria-label]="book().favorite ? 'Remove from favorites' : 'Add to favorites'"
      (click)="favorite.emit(book())"
    >
      <fo-icon name="star" [size]="15" [filled]="book().favorite" />
    </button>
    <fo-menu label="Book actions" [entries]="menu" triggerClass="icon-btn h-8 w-8" [iconSize]="16" />
  `,
})
export class BookRowComponent {
  readonly book = input.required<Book>();
  readonly collections = input.required<readonly Collection[]>();
  readonly annotationCount = input(0);
  readonly actions = input.required<BookMenuActions>();
  readonly favorite = output<Book>();

  protected readonly menu = (): ReturnType<typeof bookMenu> => bookMenu(this.book(), this.collections(), this.actions());
  protected lastOpened(): string {
    return formatRelative(this.book().lastOpenedAt);
  }
  protected added(): string {
    return formatDate(this.book().addedAt);
  }
  protected size(): string {
    return formatBytes(this.book().fileSize);
  }

  protected onDragStart(event: DragEvent): void {
    event.dataTransfer?.setData('application/x-folio-book', this.book().id);
    event.dataTransfer?.setData('text/plain', this.book().title);
  }
}
