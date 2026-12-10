import { ChangeDetectionStrategy, Component, ElementRef, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { AppStore } from '../../core/store/app-store';
import { ToastService } from '../../shared/services/toast.service';
import { IconComponent } from '../../shared/ui/icon.component';
import { FlashcardService } from '../flashcards.service';

/** Create or edit one flashcard. Opened through FlashcardService.editor. */
@Component({
  selector: 'fo-card-editor-dialog',
  imports: [IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <dialog #dlg class="modal w-[min(94vw,34rem)]" aria-labelledby="card-title" (close)="cards.editor.set(null)">
      <form class="flex flex-col gap-4 p-6" (submit)="$event.preventDefault(); save()">
        <div>
          <h2 id="card-title" class="font-serif text-xl text-ink">{{ editing() ? 'Edit flashcard' : 'New flashcard' }}</h2>
          <p class="mt-1 text-sm text-ink-muted">
            {{ sourceLabel() }}
          </p>
        </div>
        <label class="flex flex-col gap-1.5">
          <span class="text-xs font-medium text-ink-muted">Front: the question or cue</span>
          <textarea #front class="field min-h-20 resize-y" rows="3" [value]="frontText()" (input)="frontText.set(valueOf($event))" placeholder="What does the author mean by…?"></textarea>
        </label>
        <label class="flex flex-col gap-1.5">
          <span class="text-xs font-medium text-ink-muted">Back: the answer</span>
          <textarea class="field min-h-24 resize-y" rows="4" [value]="backText()" (input)="backText.set(valueOf($event))"></textarea>
        </label>
        <label class="flex flex-col gap-1.5">
          <span class="text-xs font-medium text-ink-muted">Tags</span>
          <input class="field" [value]="tagsText()" (input)="tagsText.set(valueOf($event))" placeholder="comma, separated" />
        </label>
        <div class="flex items-center justify-end gap-2">
          <button type="button" class="btn-secondary" (click)="close()">Cancel</button>
          <button type="submit" class="btn-primary" [disabled]="!valid()"><fo-icon name="check" [size]="16" /> {{ editing() ? 'Save' : 'Add card' }}</button>
        </div>
      </form>
    </dialog>
  `,
})
export class CardEditorDialogComponent {
  protected readonly cards = inject(FlashcardService);
  private readonly store = inject(AppStore);
  private readonly toast = inject(ToastService);
  private readonly dlg = viewChild.required<ElementRef<HTMLDialogElement>>('dlg');
  private readonly frontEl = viewChild.required<ElementRef<HTMLTextAreaElement>>('front');

  protected readonly frontText = signal('');
  protected readonly backText = signal('');
  protected readonly tagsText = signal('');
  protected readonly editing = computed(() => !!this.cards.editor()?.card);
  protected readonly valid = computed(() => !!this.frontText().trim() && !!this.backText().trim());
  protected readonly sourceLabel = computed(() => {
    const d = this.cards.editor()?.draft;
    if (!d) return '';
    const book = d.bookId ? this.store.library.book(d.bookId)?.title : null;
    const page = d.source.kind === 'annotation' ? ` · from your highlight on p. ${d.source.page}` : d.source.kind === 'ai' && d.source.page ? ` · p. ${d.source.page}` : '';
    return book ? `${book}${page}` : 'Not tied to a book.';
  });

  constructor() {
    effect(() => {
      const req = this.cards.editor();
      untracked(() => {
        const dlg = this.dlg().nativeElement;
        if (!req) {
          if (dlg.open) dlg.close();
          return;
        }
        this.frontText.set(req.draft.front);
        this.backText.set(req.draft.back);
        this.tagsText.set((req.draft.tags ?? []).join(', '));
        if (!dlg.open) dlg.showModal();
        requestAnimationFrame(() => {
          const el = this.frontEl().nativeElement;
          el.focus();
          el.setSelectionRange(el.value.length, el.value.length);
        });
      });
    });
  }

  protected valueOf(e: Event): string {
    const t = e.target;
    return t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement ? t.value : '';
  }

  protected close(): void {
    this.dlg().nativeElement.close();
  }

  protected save(): void {
    const req = this.cards.editor();
    if (!req || !this.valid()) return;
    const tags = [...new Set(this.tagsText().split(',').map((t) => t.trim().toLowerCase()).filter(Boolean))];
    if (req.card) {
      this.cards.update(req.card, { front: this.frontText().trim(), back: this.backText().trim(), tags });
    } else {
      this.cards.create([{ ...req.draft, front: this.frontText(), back: this.backText(), tags }]);
      this.toast.success('Flashcard added. It is due for review today.');
    }
    this.close();
  }
}
