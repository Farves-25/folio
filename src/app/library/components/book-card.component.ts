import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { Book, Collection } from '../../core/models';
import { formatRelative } from '../../core/util/format';
import { IconComponent } from '../../shared/ui/icon.component';
import { MenuComponent } from '../../shared/ui/menu.component';
import { type BookMenuActions, bookMenu } from './book-menu';
import { BookCoverComponent } from './book-cover.component';

/** A book standing on the shelf. Adjacent cards' ledges join into one shelf per row. */
@Component({
  selector: 'fo-book-card',
  imports: [RouterLink, BookCoverComponent, IconComponent, MenuComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'group relative flex flex-col', role: 'listitem' },
  template: `
    <div class="relative flex h-[var(--cover-h)] items-end justify-center px-3 sm:px-4">
      <a
        [routerLink]="['/read', book().id]"
        class="relative block w-full max-w-[var(--cover-w)] rounded-[4px] focus-visible:outline-offset-4"
        [attr.aria-label]="ariaLabel()"
        draggable="true"
        (dragstart)="onDragStart($event)"
      >
        <fo-book-cover [book]="book()" />
        @if (book().progress.percent > 0) {
          <div class="absolute inset-x-0 bottom-0 z-[2] h-[3px] bg-black/20" aria-hidden="true">
            <div class="h-full bg-accent" [style.width.%]="book().progress.percent"></div>
          </div>
        }
      </a>
      <button
        type="button"
        class="absolute top-2 right-4 z-[3] flex h-8 w-8 items-center justify-center rounded-full bg-surface-raised/90 shadow-md backdrop-blur transition-opacity sm:right-5"
        [class]="book().favorite ? 'text-accent opacity-100' : 'text-ink-muted opacity-0 group-hover:opacity-100 focus-visible:opacity-100'"
        [attr.aria-pressed]="book().favorite"
        [attr.aria-label]="book().favorite ? 'Remove from favorites' : 'Add to favorites'"
        (click)="favorite.emit(book())"
      >
        <fo-icon name="star" [size]="15" [filled]="book().favorite" />
      </button>
    </div>
    <div class="shelf-ledge" aria-hidden="true"></div>
    <div class="flex min-w-0 gap-1 px-3 pt-3 sm:px-4">
      <div class="min-w-0 flex-1">
        <a
          [routerLink]="['/read', book().id]"
          tabindex="-1"
          class="line-clamp-2 font-serif text-[15px] leading-snug font-medium text-ink hover:text-accent"
          [title]="book().title"
          >{{ book().title }}</a
        >
        <p class="mt-0.5 truncate text-xs text-ink-muted">{{ book().author || 'Unknown author' }}</p>
        <p class="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-ink-faint">
          @if (book().pdf.encrypted) {
            <span class="inline-flex items-center gap-1"><fo-icon name="lock" [size]="11" /> Locked</span>
          } @else {
            <span>{{ status() }}</span>
          }
          @if (book().pageCount) {
            <span aria-hidden="true">·</span><span>{{ book().pageCount }} pp</span>
          }
          @if (annotationCount() > 0) {
            <span aria-hidden="true">·</span><span>{{ annotationCount() }} notes</span>
          }
        </p>
      </div>
      <fo-menu class="-mr-2 shrink-0" label="Book actions" [entries]="menu" triggerClass="icon-btn h-8 w-8" [iconSize]="16" />
    </div>
  `,
})
export class BookCardComponent {
  readonly book = input.required<Book>();
  readonly collections = input.required<readonly Collection[]>();
  readonly annotationCount = input(0);
  readonly actions = input.required<BookMenuActions>();
  readonly favorite = output<Book>();

  protected readonly menu = (): ReturnType<typeof bookMenu> => bookMenu(this.book(), this.collections(), this.actions());

  protected readonly status = computed(() => {
    const b = this.book();
    if (b.progress.finishedAt) return 'Finished';
    if (b.lastOpenedAt === null) return 'New';
    return `${Math.round(b.progress.percent)}% · ${formatRelative(b.lastOpenedAt)}`;
  });

  protected readonly ariaLabel = computed(() => {
    const b = this.book();
    const parts = [b.title];
    if (b.author) parts.push(`by ${b.author}`);
    if (b.progress.percent > 0) parts.push(`${Math.round(b.progress.percent)}% read`);
    return parts.join(', ');
  });

  protected onDragStart(event: DragEvent): void {
    event.dataTransfer?.setData('application/x-folio-book', this.book().id);
    event.dataTransfer?.setData('text/plain', this.book().title);
    if (event.dataTransfer) event.dataTransfer.effectAllowed = 'copyLink';
  }
}
