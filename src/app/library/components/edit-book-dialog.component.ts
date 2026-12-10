import { ChangeDetectionStrategy, Component, ElementRef, computed, effect, inject, signal, viewChild } from '@angular/core';
import type { Book } from '../../core/models';
import { PdfPasswordError } from '../../core/pdf/pdf.service';
import { AppStore } from '../../core/store/app-store';
import { formatBytes, formatDate } from '../../core/util/format';
import { DialogService } from '../../shared/services/dialog.service';
import { ToastService } from '../../shared/services/toast.service';
import { IconComponent } from '../../shared/ui/icon.component';
import { BookEditorService } from '../services/book-editor.service';
import { LibraryService } from '../services/library.service';
import { BookCoverComponent } from './book-cover.component';

interface Draft {
  title: string;
  author: string;
  description: string;
  tags: string[];
  collectionIds: string[];
  favorite: boolean;
}

@Component({
  selector: 'fo-edit-book-dialog',
  imports: [IconComponent, BookCoverComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <dialog #dlg class="modal w-[min(94vw,44rem)]" aria-labelledby="edit-book-title" (close)="editor.close()">
      @if (book(); as b) {
        <form class="flex max-h-[88vh] flex-col" (submit)="save($event)">
          <header class="flex items-center justify-between border-b border-line px-6 py-4">
            <h2 id="edit-book-title" class="font-serif text-xl text-ink">Edit details</h2>
            <button type="button" class="icon-btn" aria-label="Close" (click)="close()"><fo-icon name="x" /></button>
          </header>

          <div class="grid flex-1 gap-6 overflow-y-auto px-6 py-5 sm:grid-cols-[9.5rem_1fr]">
            <!-- Cover -->
            <div class="flex flex-col gap-3">
              <fo-book-cover [book]="b" class="w-full" />
              <div class="flex flex-col gap-1.5">
                <span class="eyebrow">Cover</span>
                <div class="flex items-center gap-1.5">
                  <label class="sr-only" for="cover-page">Cover page number</label>
                  <input
                    id="cover-page"
                    #pageInput
                    type="number"
                    min="1"
                    [max]="b.pageCount || 1"
                    [value]="b.cover.kind === 'page' ? b.cover.page : 1"
                    class="field h-8 w-16 px-2 text-xs"
                    [disabled]="b.pdf.encrypted"
                  />
                  <button
                    type="button"
                    class="btn-secondary h-8 flex-1 px-2 text-xs"
                    [disabled]="busy() || b.pdf.encrypted"
                    (click)="coverFromPage(b, +pageInput.value)"
                  >
                    Use page
                  </button>
                </div>
                <button type="button" class="btn-secondary h-8 text-xs" [disabled]="busy()" (click)="coverFromImage(b)">
                  <fo-icon name="image" [size]="14" /> Upload image
                </button>
                @if (b.cover.kind !== 'generated') {
                  <button type="button" class="btn-ghost h-8 text-xs" [disabled]="busy()" (click)="generatedCover(b)">Use plain cover</button>
                }
              </div>
            </div>

            <!-- Fields -->
            <div class="flex min-w-0 flex-col gap-4">
              <label class="flex flex-col gap-1.5 text-sm font-medium text-ink">
                Title
                <input #t class="field" name="title" [value]="draft().title" (input)="patch({ title: t.value })" required />
              </label>
              <label class="flex flex-col gap-1.5 text-sm font-medium text-ink">
                Author
                <input #a class="field" name="author" [value]="draft().author" (input)="patch({ author: a.value })" />
              </label>
              <label class="flex flex-col gap-1.5 text-sm font-medium text-ink">
                Description
                <textarea #d class="field" rows="3" name="description" [value]="draft().description" (input)="patch({ description: d.value })"></textarea>
              </label>

              <div class="flex flex-col gap-1.5">
                <label for="tag-input" class="text-sm font-medium text-ink">Tags</label>
                <div class="field flex h-auto min-h-9 flex-wrap items-center gap-1.5 py-1.5">
                  @for (tag of draft().tags; track tag) {
                    <span class="inline-flex items-center gap-1 rounded-full bg-accent-soft py-0.5 pr-1 pl-2.5 text-xs text-accent">
                      #{{ tag }}
                      <button type="button" class="rounded-full p-0.5 hover:bg-accent/15" [attr.aria-label]="'Remove tag ' + tag" (click)="removeTag(tag)">
                        <fo-icon name="x" [size]="11" />
                      </button>
                    </span>
                  }
                  <input
                    id="tag-input"
                    #tagInput
                    class="min-w-24 flex-1 bg-transparent text-sm outline-none placeholder:text-ink-faint"
                    placeholder="Add a tag, press Enter"
                    list="known-tags"
                    (keydown)="onTagKey($event, tagInput)"
                    (blur)="commitTag(tagInput)"
                  />
                  <datalist id="known-tags">
                    @for (t of knownTags(); track t) {
                      <option [value]="t"></option>
                    }
                  </datalist>
                </div>
              </div>

              @if (store.library.collections().length) {
                <fieldset class="flex flex-col gap-1.5">
                  <legend class="mb-1.5 text-sm font-medium text-ink">Collections</legend>
                  <div class="flex flex-wrap gap-1.5">
                    @for (c of store.library.collections(); track c.id) {
                      <button type="button" class="chip" [attr.aria-pressed]="draft().collectionIds.includes(c.id)" (click)="toggleCollection(c.id)">
                        <fo-icon name="folder" [size]="12" /> {{ c.name }}
                      </button>
                    }
                  </div>
                </fieldset>
              }

              <label class="flex items-center gap-2 text-sm text-ink">
                <input #fav type="checkbox" class="h-4 w-4 accent-[var(--accent)]" [checked]="draft().favorite" (change)="patch({ favorite: fav.checked })" />
                Favorite
              </label>

              <dl class="grid grid-cols-2 gap-x-4 gap-y-1 rounded-xl bg-surface-sunken px-4 py-3 text-xs">
                <dt class="text-ink-faint">File</dt>
                <dd class="truncate text-ink-muted" [title]="b.fileName">{{ b.fileName }}</dd>
                <dt class="text-ink-faint">Size</dt>
                <dd class="text-ink-muted">{{ size(b.fileSize) }}</dd>
                <dt class="text-ink-faint">Pages</dt>
                <dd class="text-ink-muted">{{ b.pageCount || 'Unknown' }}</dd>
                <dt class="text-ink-faint">Added</dt>
                <dd class="text-ink-muted">{{ date(b.addedAt) }}</dd>
                @if (b.pdf.scanned) {
                  <dt class="text-ink-faint">Text</dt>
                  <dd class="text-ink-muted">Scanned (no text layer)</dd>
                }
                @if (b.pdf.encrypted) {
                  <dt class="text-ink-faint">Security</dt>
                  <dd class="text-ink-muted">Password protected</dd>
                }
              </dl>
            </div>
          </div>

          <footer class="flex justify-end gap-2 border-t border-line px-6 py-4">
            <button type="button" class="btn-secondary" (click)="close()">Cancel</button>
            <button type="submit" class="btn-primary" [disabled]="!draft().title.trim()">Save</button>
          </footer>
        </form>
      }
    </dialog>
  `,
})
export class EditBookDialogComponent {
  protected readonly editor = inject(BookEditorService);
  protected readonly store = inject(AppStore);
  private readonly library = inject(LibraryService);
  private readonly toast = inject(ToastService);
  private readonly dialogs = inject(DialogService);
  private readonly dlg = viewChild.required<ElementRef<HTMLDialogElement>>('dlg');

  protected readonly book = computed<Book | undefined>(() => {
    const id = this.editor.bookId();
    return id ? this.store.library.book(id) : undefined;
  });
  protected readonly draft = signal<Draft>({ title: '', author: '', description: '', tags: [], collectionIds: [], favorite: false });
  protected readonly busy = signal(false);
  protected readonly knownTags = computed(() => this.store.library.tags().map((t) => t.tag));

  constructor() {
    effect(() => {
      const id = this.editor.bookId();
      const el = this.dlg().nativeElement;
      if (id && !el.open) {
        const b = this.store.library.book(id);
        if (!b) return this.editor.close();
        this.draft.set({
          title: b.title,
          author: b.author,
          description: b.description,
          tags: [...b.tags],
          collectionIds: [...b.collectionIds],
          favorite: b.favorite,
        });
        el.showModal();
      } else if (!id && el.open) {
        el.close();
      }
    });
  }

  protected patch(p: Partial<Draft>): void {
    this.draft.update((d) => ({ ...d, ...p }));
  }

  protected onTagKey(e: KeyboardEvent, input: HTMLInputElement): void {
    if (e.key === 'Enter' || e.key === ',') {
      e.preventDefault();
      this.commitTag(input);
    } else if (e.key === 'Backspace' && !input.value) {
      const tags = this.draft().tags;
      if (tags.length) this.patch({ tags: tags.slice(0, -1) });
    }
  }

  protected commitTag(input: HTMLInputElement): void {
    const value = input.value.trim().replace(/^#/, '').toLowerCase();
    input.value = '';
    if (value && !this.draft().tags.includes(value)) this.patch({ tags: [...this.draft().tags, value] });
  }

  protected removeTag(tag: string): void {
    this.patch({ tags: this.draft().tags.filter((t) => t !== tag) });
  }

  protected toggleCollection(id: string): void {
    const ids = this.draft().collectionIds;
    this.patch({ collectionIds: ids.includes(id) ? ids.filter((c) => c !== id) : [...ids, id] });
  }

  protected save(e: Event): void {
    e.preventDefault();
    const b = this.book();
    const d = this.draft();
    if (!b || !d.title.trim()) return;
    this.store.library.updateBook(
      b.id,
      {
        title: d.title.trim(),
        author: d.author.trim(),
        description: d.description.trim(),
        tags: d.tags,
        collectionIds: d.collectionIds.filter((id) => this.store.library.collectionsById()[id]),
        favorite: d.favorite,
      },
      'editDetails',
    );
    this.close();
  }

  protected close(): void {
    this.editor.close();
  }

  protected async coverFromPage(b: Book, page: number): Promise<void> {
    await this.run(() => this.library.setCoverFromPage(b.id, page || 1));
  }

  protected coverFromImage(b: Book): void {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/*';
    input.addEventListener('change', () => {
      const file = input.files?.[0];
      if (file) void this.run(() => this.library.setCoverFromImage(b.id, file));
    });
    input.click();
  }

  protected async generatedCover(b: Book): Promise<void> {
    await this.run(() => this.library.useGeneratedCover(b.id));
  }

  private async run(task: () => Promise<void>): Promise<void> {
    this.busy.set(true);
    try {
      await task();
    } catch (error) {
      if (error instanceof PdfPasswordError) {
        await this.dialogs.confirm({ title: 'Password protected', message: 'Open the book once with its password, then pick a cover page.', confirmLabel: 'OK' });
      } else {
        this.toast.error(error instanceof Error ? error.message : 'Could not update the cover');
      }
    } finally {
      this.busy.set(false);
    }
  }

  protected size(bytes: number): string {
    return formatBytes(bytes);
  }
  protected date(ts: number): string {
    return formatDate(ts);
  }
}
