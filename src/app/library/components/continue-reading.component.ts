import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { Book } from '../../core/models';
import { formatRelative } from '../../core/util/format';
import { IconComponent } from '../../shared/ui/icon.component';
import { BookCoverComponent } from './book-cover.component';

@Component({
  selector: 'fo-continue-reading',
  imports: [RouterLink, BookCoverComponent, IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section aria-labelledby="continue-heading" class="rise-in">
      <h2 id="continue-heading" class="eyebrow mb-3">Continue reading</h2>
      <ul class="-mx-2 flex snap-x gap-3 overflow-x-auto px-2 pb-3" role="list">
        @for (book of books(); track book.id) {
          <li class="w-[min(85vw,20rem)] shrink-0 snap-start">
            <a
              [routerLink]="['/read', book.id]"
              class="group flex h-full items-center gap-4 rounded-2xl border border-line bg-surface-raised p-3 pr-4 shadow-sm transition-all hover:-translate-y-0.5 hover:border-line-strong hover:shadow-md"
            >
              <fo-book-cover class="w-14 shrink-0" [book]="book" [compact]="true" />
              <div class="min-w-0 flex-1">
                <div class="line-clamp-2 font-serif text-[15px] leading-snug font-medium text-ink">{{ book.title }}</div>
                <div class="mt-2 h-1 overflow-hidden rounded-full bg-line">
                  <div class="h-full rounded-full bg-accent" [style.width.%]="book.progress.percent"></div>
                </div>
                <div class="mt-1.5 flex items-center justify-between text-[11px] text-ink-faint">
                  <span>Page {{ book.progress.page }} of {{ book.pageCount }}</span>
                  <span>{{ relative(book.lastOpenedAt) }}</span>
                </div>
              </div>
              <fo-icon name="chevron-right" class="text-ink-faint transition-transform group-hover:translate-x-0.5" />
            </a>
          </li>
        }
      </ul>
    </section>
  `,
})
export class ContinueReadingComponent {
  readonly books = input.required<readonly Book[]>();
  protected relative(ts: number | null): string {
    return formatRelative(ts);
  }
}
