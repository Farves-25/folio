import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, afterRenderEffect, computed, inject, viewChild } from '@angular/core';
import { IconComponent } from '../../shared/ui/icon.component';
import { DictionaryService } from '../dictionary.service';

/** Floating definition for a looked-up word, with "Save to vocabulary". */
@Component({
  selector: 'fo-dictionary-card',
  imports: [IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'contents' },
  template: `
    @if (dict.current(); as l) {
      <div class="fixed inset-0 z-40" (pointerdown)="dict.close()" aria-hidden="true"></div>
      <section #card tabindex="-1" class="dict-card pop-in fixed z-50 outline-none" role="dialog" aria-label="Definition" [style.left.px]="pos().x" [style.top.px]="pos().y">
        <header class="flex items-start gap-2">
          <div class="min-w-0 flex-1">
            <h2 class="font-serif text-2xl leading-tight text-ink">{{ l.word }}</h2>
            @if (l.entry?.phonetic) {
              <p class="text-sm text-ink-muted">{{ l.entry?.phonetic }}</p>
            }
          </div>
          <button type="button" class="icon-btn h-8 w-8" aria-label="Close" (click)="dict.close()"><fo-icon name="x" [size]="16" /></button>
        </header>
        <div class="mt-2 max-h-64 overflow-y-auto pr-1 text-sm leading-relaxed text-ink">
          @switch (l.status) {
            @case ('loading') {
              <div class="flex flex-col gap-2 py-1" aria-busy="true"><div class="skeleton h-3 w-3/4 rounded"></div><div class="skeleton h-3 w-1/2 rounded"></div></div>
            }
            @case ('offline') {
              <p class="text-ink-muted">Couldn't reach the dictionary. Check your connection; words you have looked up before work offline.</p>
            }
            @default {
              @if (l.entry?.found) {
                @for (m of l.entry?.meanings ?? []; track $index) {
                  <p class="eyebrow mt-2 first:mt-0">{{ m.partOfSpeech }}</p>
                  <ol class="ml-4 list-decimal">
                    @for (d of m.definitions; track $index) {
                      <li class="mt-0.5">{{ d }}</li>
                    }
                  </ol>
                }
              } @else {
                <p class="text-ink-muted">No definition found for “{{ l.word }}”.</p>
              }
            }
          }
        </div>
        <footer class="mt-3 flex items-center gap-2 border-t border-line pt-3">
          <span class="flex-1 text-[11px] text-ink-faint">Free Dictionary API</span>
          @if (saved()) {
            <span class="flex items-center gap-1 text-xs text-success"><fo-icon name="check" [size]="14" /> In vocabulary</span>
          } @else {
            <button type="button" class="btn-secondary h-8 px-3 text-xs" [disabled]="l.status === 'loading'" (click)="dict.save(l)">
              <fo-icon name="bookmark-plus" [size]="14" /> Save to vocabulary
            </button>
          }
        </footer>
      </section>
    }
  `,
  styles: `
    .dict-card {
      width: min(22rem, calc(100vw - 1rem));
      border-radius: 1rem;
      border: 1px solid var(--line);
      background: var(--surface-raised);
      padding: 1rem 1.125rem;
      box-shadow: 0 18px 40px rgb(0 0 0 / 0.16);
    }
  `,
})
export class DictionaryCardComponent {
  protected readonly dict = inject(DictionaryService);
  private readonly card = viewChild<ElementRef<HTMLElement>>('card');
  private lastWord = '';

  constructor() {
    // Escape closes the card before any reader shortcut sees it.
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape' || !this.dict.current()) return;
      e.stopPropagation();
      e.preventDefault();
      this.dict.close();
    };
    window.addEventListener('keydown', onKey, true);
    inject(DestroyRef).onDestroy(() => window.removeEventListener('keydown', onKey, true));
    // Move focus into a newly opened card so it can be read and used by keyboard.
    afterRenderEffect(() => {
      const word = this.dict.current()?.word ?? '';
      const el = this.card()?.nativeElement;
      if (el && word && word !== this.lastWord) el.focus({ preventScroll: true });
      this.lastWord = word;
    });
  }

  protected readonly saved = computed(() => {
    const l = this.dict.current();
    return !!l && !!this.dict.saved(l.word);
  });
  protected readonly pos = computed(() => {
    const l = this.dict.current();
    if (!l) return { x: 0, y: 0 };
    const w = Math.min(352, window.innerWidth - 16);
    const x = Math.min(Math.max(8, l.x - w / 2), window.innerWidth - w - 8);
    const below = l.y + 12;
    const y = below + 300 > window.innerHeight ? Math.max(8, l.y - 320) : below;
    return { x, y };
  });
}
