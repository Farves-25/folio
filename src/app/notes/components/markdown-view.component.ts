import { ChangeDetectionStrategy, Component, DOCUMENT, ElementRef, effect, inject, input, output, DestroyRef } from '@angular/core';
import { Router } from '@angular/router';
import { AnnotationService } from '../../annotations/annotation.service';
import { AppStore } from '../../core/store/app-store';
import { type FolioLink, enhance, parseFolioLink, renderMarkdown } from '../markdown';
import { NotesService } from '../notes.service';

/** Rendered note: math, quote cards that jump to their page, live checkboxes, stored images. */
@Component({
  selector: 'fo-markdown-view',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: 'note-prose block',
    '(click)': 'onClick($event)',
    '(change)': 'onChange($event)',
  },
  template: '',
})
export class MarkdownViewComponent {
  private readonly el = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly doc = inject(DOCUMENT);
  private readonly store = inject(AppStore);
  private readonly notes = inject(NotesService);
  private readonly annotations = inject(AnnotationService);
  private readonly router = inject(Router);

  readonly source = input.required<string>();
  readonly empty = input('Nothing written yet.');
  readonly taskToggled = output<number>();

  constructor() {
    let timer: ReturnType<typeof setTimeout> | null = null;
    let first = true;
    inject(DestroyRef).onDestroy(() => timer !== null && clearTimeout(timer));
    effect(() => {
      const src = this.source();
      if (timer !== null) clearTimeout(timer);
      // First paint is immediate; while typing, wait for a pause (longer for long notes).
      if (first) this.render(src);
      else timer = setTimeout(() => this.render(src), Math.min(400, 60 + src.length / 200));
      first = false;
    });
  }

  private render(src: string): void {
    {
      const root = this.el.nativeElement;
      root.replaceChildren();
      if (!src.trim()) {
        const p = this.doc.createElement('p');
        p.className = 'note-empty';
        p.textContent = this.empty();
        root.append(p);
        return;
      }
      root.append(renderMarkdown(src, this.doc));
      enhance(root, { describe: (l) => this.describe(l), asset: (id) => this.notes.assetUrl(id) });
    }
  }

  private describe(link: FolioLink): string {
    const title = this.store.library.book(link.bookId)?.title;
    return title ? `${title} · p. ${link.page}` : `Page ${link.page} (book removed)`;
  }

  protected onClick(e: MouseEvent): void {
    const a = e.target instanceof Element ? e.target.closest<HTMLAnchorElement>('a.folio-link') : null;
    if (!a) return;
    e.preventDefault();
    const link = parseFolioLink(a.getAttribute('href') ?? '');
    if (!link || !this.store.library.book(link.bookId)) return;
    void this.router.navigate(['/read', link.bookId], { queryParams: { page: link.page } }).then(() => {
      if (link.annotationId && this.annotations.get(link.annotationId)) {
        setTimeout(() => this.annotations.select(link.bookId, [link.annotationId!]), 450);
      }
    });
  }

  protected onChange(e: Event): void {
    const box = e.target;
    if (!(box instanceof HTMLInputElement) || box.type !== 'checkbox' || box.dataset['task'] === undefined) return;
    this.taskToggled.emit(Number(box.dataset['task']));
  }
}
