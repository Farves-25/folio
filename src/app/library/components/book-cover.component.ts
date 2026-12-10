import { ChangeDetectionStrategy, Component, computed, inject, input, resource } from '@angular/core';
import type { Book } from '../../core/models';
import { clamp } from '../../core/util/object';
import { hueFromString } from '../../core/util/format';
import { IconComponent } from '../../shared/ui/icon.component';
import { CoverService } from '../services/cover.service';

/**
 * A book cover: the stored thumbnail, a typographic cover for locked or
 * cover-less PDFs, and a shimmer while the image loads from IndexedDB.
 * Width comes from the container; height follows the PDF's page proportions.
 */
@Component({
  selector: 'fo-book-cover',
  imports: [IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block' },
  template: `
    <div class="book-cover w-full" [style.aspect-ratio]="ratio()">
      @if (cover.isLoading() && book().cover.kind !== 'generated') {
        <div class="skeleton absolute inset-0"></div>
      } @else if (cover.value(); as url) {
        <img [src]="url" alt="" class="fade-in absolute inset-0 h-full w-full object-cover" decoding="async" draggable="false" />
      } @else {
        <div
          class="absolute inset-0 flex flex-col justify-between p-[12%] text-left"
          [style.background]="generatedBg()"
          [style.color]="'hsl(' + hue() + ' 30% 94%)'"
        >
          <div class="h-px w-1/3 bg-current opacity-50"></div>
          <div>
            <div class="font-serif leading-[1.08] font-medium" [style.font-size.px]="titleSize()">{{ book().title }}</div>
            @if (book().author) {
              <div class="mt-2 text-[0.65em] tracking-wide uppercase opacity-75" [style.font-size.px]="titleSize() * 0.62">
                {{ book().author }}
              </div>
            }
          </div>
          <div class="flex items-center justify-between opacity-70">
            <div class="h-px w-1/4 bg-current"></div>
            @if (book().pdf.encrypted) {
              <fo-icon name="lock" [size]="compact() ? 10 : 14" label="Password protected" />
            }
          </div>
        </div>
      }
    </div>
  `,
})
export class BookCoverComponent {
  private readonly covers = inject(CoverService);
  readonly book = input.required<Book>();
  /** Smaller type for thumbnails in lists. */
  readonly compact = input(false);

  protected readonly cover = resource({
    params: () => ({ id: this.book().id, version: this.book().coverVersion, kind: this.book().cover.kind }),
    loader: ({ params }) => (params.kind === 'generated' ? Promise.resolve(null) : this.covers.url(params.id, params.version)),
  });

  protected readonly ratio = computed(() => {
    const { pageWidth, pageHeight } = this.book().pdf;
    const r = pageWidth > 0 && pageHeight > 0 ? pageWidth / pageHeight : 0.75;
    return String(clamp(r, 0.58, 0.9));
  });

  protected readonly hue = computed(() => hueFromString(this.book().title + this.book().author));
  protected readonly generatedBg = computed(() => {
    const h = this.hue();
    return `linear-gradient(160deg, hsl(${h} 32% 34%), hsl(${(h + 24) % 360} 38% 22%))`;
  });
  protected readonly titleSize = computed(() => {
    const len = this.book().title.length;
    const base = this.compact() ? 7 : len > 60 ? 13 : len > 30 ? 15 : 18;
    return base;
  });
}
