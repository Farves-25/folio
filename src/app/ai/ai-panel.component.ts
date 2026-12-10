import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { MarkdownViewComponent } from '../notes/components/markdown-view.component';
import { NotesService } from '../notes/notes.service';
import { ToastService } from '../shared/services/toast.service';
import { IconComponent } from '../shared/ui/icon.component';
import { FlashcardService } from '../study/flashcards.service';
import { AiService, type AiTask } from './ai.service';

/** The AI sheet in the reader: task buttons, the streamed answer, and what to do with it. */
@Component({
  selector: 'fo-ai-panel',
  imports: [RouterLink, IconComponent, MarkdownViewComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'contents' },
  template: `
    @if (ai.open()) {
      <aside class="ai-sheet pop-in fixed z-40 flex flex-col" aria-label="AI study help" role="complementary">
        <header class="flex items-center gap-2 border-b border-line py-2 pr-2 pl-4">
          <fo-icon name="sparkles" [size]="17" class="text-accent" />
          <h2 class="flex-1 text-sm font-medium text-ink">{{ run()?.title ?? 'Ask Claude' }}</h2>
          <button type="button" class="icon-btn h-8 w-8" aria-label="Close AI panel" (click)="ai.close()"><fo-icon name="x" [size]="16" /></button>
        </header>

        <div class="flex flex-wrap gap-1.5 border-b border-line px-4 py-2.5">
          @for (t of tasks; track t.id) {
            <button type="button" class="chip" [attr.aria-pressed]="run()?.task === t.id" [disabled]="t.id === 'explain'" (click)="ai.start(t.id)">{{ t.label }}</button>
          }
        </div>

        <div class="min-h-0 flex-1 overflow-y-auto px-4 py-3" aria-live="polite" [attr.aria-busy]="run()?.status === 'running'">
          @if (run(); as r) {
            @if (r.scope) {
              <p class="mb-2 text-[11px] text-ink-faint">{{ r.scope }}</p>
            }
            @if (r.notice) {
              <p class="mb-2 rounded-lg bg-surface-sunken px-3 py-2 text-xs text-ink-muted">{{ r.notice }}</p>
            }
            @if (r.status === 'error') {
              <div class="rounded-lg border border-line bg-surface-sunken px-3 py-3 text-sm text-ink">
                {{ r.error }}
                @if (!ai.ready()) {
                  <a routerLink="/settings" fragment="ai" class="mt-2 block text-accent hover:underline">Open AI settings</a>
                }
              </div>
            }
            @if (r.text) {
              <fo-markdown-view [source]="r.text" />
            }
            @if (r.items.length) {
              <ul class="flex flex-col gap-2" role="list">
                @for (q of r.items; track $index) {
                  <li class="rounded-xl border border-line p-3">
                    <label class="flex gap-2.5">
                      @if (r.task === 'flashcards') {
                        <input type="checkbox" class="mt-1 accent-[var(--accent)]" [checked]="picked().has($index)" (change)="togglePick($index)" [attr.aria-label]="'Keep card ' + ($index + 1)" />
                      }
                      <span class="min-w-0 flex-1">
                        <span class="block text-sm font-medium text-ink">{{ q.question }}</span>
                        @if (r.task === 'flashcards' || revealed().has($index)) {
                          <span class="mt-1 block text-sm text-ink-muted">{{ q.answer }}</span>
                        }
                      </span>
                    </label>
                    @if (r.task === 'quiz' && !revealed().has($index)) {
                      <button type="button" class="mt-1.5 text-xs text-accent hover:underline" (click)="reveal($index)">Show answer</button>
                    }
                  </li>
                }
              </ul>
            }
            @if (r.status === 'running' && !r.text) {
              <div class="flex flex-col gap-2 py-2">
                <div class="skeleton h-3 w-5/6 rounded"></div>
                <div class="skeleton h-3 w-2/3 rounded"></div>
                <div class="skeleton h-3 w-3/4 rounded"></div>
                <p class="mt-1 text-xs text-ink-faint">Claude is reading…</p>
              </div>
            }
          } @else {
            <p class="text-sm text-ink-muted">Pick a task. Claude reads the current page or chapter and answers here. Select text and choose “Explain” to ask about a passage.</p>
          }
        </div>

        <footer class="flex flex-wrap items-center gap-2 border-t border-line px-4 py-2.5">
          @if (run()?.status === 'running') {
            <button type="button" class="btn-secondary h-8 text-xs" (click)="ai.cancel()"><fo-icon name="x" [size]="14" /> Stop</button>
          } @else if (run()?.status === 'done') {
            @if (run()?.task === 'flashcards' || run()?.task === 'quiz') {
              <button type="button" class="btn-primary h-8 text-xs" [disabled]="!cardCount()" (click)="addCards()"><fo-icon name="cards" [size]="14" /> Add {{ cardCount() }} {{ cardCount() === 1 ? 'card' : 'cards' }}</button>
            }
            <button type="button" class="btn-secondary h-8 text-xs" (click)="toNotes()"><fo-icon name="notebook" [size]="14" /> Save to notes</button>
            <button type="button" class="btn-ghost h-8 text-xs" (click)="copy()"><fo-icon name="copy" [size]="14" /> Copy</button>
          }
          <span class="ml-auto text-[10px] text-ink-faint">AI can be wrong. Check against the text.</span>
        </footer>
      </aside>
    }
  `,
  styles: `
    .ai-sheet {
      right: 0.75rem;
      bottom: 4.25rem;
      top: 4.25rem;
      width: min(26rem, calc(100vw - 1.5rem));
      border-radius: 1rem;
      border: 1px solid var(--line);
      background: var(--surface-raised);
      box-shadow: 0 24px 60px rgb(0 0 0 / 0.2);
    }
  `,
})
export class AiPanelComponent {
  protected readonly ai = inject(AiService);
  private readonly notes = inject(NotesService);
  private readonly cards = inject(FlashcardService);
  private readonly toast = inject(ToastService);

  protected readonly run = this.ai.run;
  protected readonly picked = signal<ReadonlySet<number>>(new Set());
  protected readonly revealed = signal<ReadonlySet<number>>(new Set());
  protected readonly cardCount = computed(() => (this.run()?.task === 'quiz' ? (this.run()?.items.length ?? 0) : this.picked().size));

  protected readonly tasks: readonly { id: AiTask; label: string }[] = [
    { id: 'summary-page', label: 'Summarize page' },
    { id: 'summary-chapter', label: 'Summarize chapter' },
    { id: 'quiz', label: 'Quiz me' },
    { id: 'flashcards', label: 'Make flashcards' },
  ];

  constructor() {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape' || !this.ai.open()) return;
      e.stopPropagation();
      this.ai.close();
    };
    window.addEventListener('keydown', onKey, true);
    inject(DestroyRef).onDestroy(() => window.removeEventListener('keydown', onKey, true));
    // New flashcard suggestions start all picked.
    effect(() => {
      const r = this.run();
      const n = r?.items.length ?? 0;
      const id = r?.id;
      untracked(() => {
        void id;
        this.picked.set(new Set(Array.from({ length: n }, (_, i) => i)));
        this.revealed.set(new Set());
      });
    });
  }

  protected togglePick(i: number): void {
    const next = new Set(this.picked());
    if (next.has(i)) next.delete(i);
    else next.add(i);
    this.picked.set(next);
  }

  protected reveal(i: number): void {
    this.revealed.set(new Set([...this.revealed(), i]));
  }

  protected addCards(): void {
    const r = this.run();
    if (!r) return;
    const chosen = r.task === 'quiz' ? r.items : r.items.filter((_, i) => this.picked().has(i));
    const made = this.cards.create(chosen.map((q) => ({ front: q.question, back: q.answer, bookId: r.bookId, source: { kind: 'ai' as const, page: r.page }, tags: ['ai'] })));
    this.toast.success(`${made.length} flashcards added`);
  }

  private markdown(): string {
    const r = this.run();
    if (!r) return '';
    const body = r.items.length ? r.items.map((q, i) => `${i + 1}. **${q.question}**  \n   ${q.answer}`).join('\n') : r.text;
    return `### ${r.title}\n_${r.scope}, with Claude_\n\n${body}\n`;
  }

  protected toNotes(): void {
    const r = this.run();
    if (!r) return;
    const id = this.notes.activeId(r.bookId) ?? this.notes.create(r.bookId).id;
    this.notes.send(id, this.markdown());
    this.toast.success('Saved to this book’s notes');
  }

  protected async copy(): Promise<void> {
    await navigator.clipboard.writeText(this.markdown());
    this.toast.success('Copied');
  }
}
