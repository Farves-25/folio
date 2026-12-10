import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, computed, effect, inject, signal, viewChild } from '@angular/core';
import { type Command, CommandService } from '../../core/commands/command.service';
import { fuzzyScore } from '../../core/commands/fuzzy';
import { formatKeys } from '../../core/commands/shortcut.service';
import { UiStore } from '../../core/store/slices/ui.store';
import { IconComponent } from './icon.component';

interface Row {
  readonly cmd: Command;
  readonly section: string;
}

@Component({
  selector: 'fo-command-palette',
  imports: [IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <dialog #dlg class="modal palette top-[12vh] m-auto mt-[12vh] w-[min(94vw,36rem)]" aria-label="Command palette" (close)="commands.paletteOpen.set(false)">
      <div class="flex items-center gap-3 border-b border-line px-4">
        <fo-icon name="search" class="text-ink-faint" />
        <input
          #input
          class="h-13 flex-1 bg-transparent text-[15px] text-ink outline-none placeholder:text-ink-faint"
          placeholder="Type a command or search books…"
          role="combobox"
          aria-expanded="true"
          aria-controls="palette-list"
          aria-autocomplete="list"
          [attr.aria-activedescendant]="rows().length ? 'palette-opt-' + active() : null"
          [value]="query()"
          (input)="query.set(input.value); active.set(0)"
          (keydown)="onKeydown($event)"
          autocomplete="off"
          spellcheck="false"
        />
        <kbd class="kbd">Esc</kbd>
      </div>
      <ul id="palette-list" role="listbox" class="max-h-[min(60vh,26rem)] overflow-y-auto p-2" aria-label="Commands">
        @for (row of rows(); track row.cmd.id; let i = $index) {
          @if (i === 0 || rows()[i - 1]?.section !== row.section) {
            <li role="presentation" class="px-3 pb-1 pt-3 text-[11px] font-semibold uppercase tracking-wider text-ink-faint first:pt-1">
              {{ row.section }}
            </li>
          }
          <li
            [id]="'palette-opt-' + i"
            role="option"
            [attr.aria-selected]="i === active()"
            class="flex cursor-pointer items-center gap-3 rounded-lg px-3 py-2 text-sm text-ink"
            [class.bg-accent-soft]="i === active()"
            (mousemove)="active.set(i)"
            (click)="execute(row.cmd)"
          >
            <fo-icon [name]="row.cmd.icon ?? 'command'" [size]="16" class="text-ink-muted" />
            <span class="min-w-0 flex-1 truncate">{{ row.cmd.title }}</span>
            @if (row.cmd.hint) {
              <span class="truncate text-xs text-ink-faint">{{ row.cmd.hint }}</span>
            }
            @if (row.cmd.keys?.[0]; as binding) {
              <span class="flex gap-1">
                @for (k of keys(binding); track $index) {
                  <kbd class="kbd">{{ k }}</kbd>
                }
              </span>
            }
          </li>
        } @empty {
          <li class="px-3 py-10 text-center text-sm text-ink-muted">No matching commands</li>
        }
      </ul>
    </dialog>
  `,
})
export class CommandPaletteComponent {
  protected readonly commands = inject(CommandService);
  private readonly ui = inject(UiStore);
  private readonly dlg = viewChild.required<ElementRef<HTMLDialogElement>>('dlg');
  private readonly input = viewChild.required<ElementRef<HTMLInputElement>>('input');

  protected readonly query = signal('');
  protected readonly active = signal(0);

  protected readonly rows = computed<Row[]>(() => {
    if (!this.commands.paletteOpen()) return [];
    const q = this.query().trim();
    const list = this.commands.available().filter((c) => !c.paletteHidden);
    if (!q) {
      const recent = this.ui
        .recentCommands()
        .map((id) => list.find((c) => c.id === id))
        .filter((c): c is Command => !!c && c.group !== 'Books');
      const recentIds = new Set(recent.map((c) => c.id));
      return [
        ...recent.map((cmd) => ({ cmd, section: 'Recent' })),
        ...list
          .filter((c) => !recentIds.has(c.id) && c.group !== 'Books')
          .map((cmd) => ({ cmd, section: cmd.group }))
          .sort((a, b) => groupRank(a.section) - groupRank(b.section)),
      ];
    }
    return list
      .map((cmd) => ({ cmd, score: fuzzyScore(q, `${cmd.title} ${cmd.keywords ?? ''}`) }))
      .filter((r): r is { cmd: Command; score: number } => r.score !== null)
      .sort((a, b) => b.score - a.score)
      .slice(0, 40)
      .map(({ cmd }) => ({ cmd, section: cmd.group }))
      .sort((a, b) => groupRank(a.section) - groupRank(b.section));
  });

  constructor() {
    this.commands.setPaletteHost(() => this.openNow());
    inject(DestroyRef).onDestroy(() => this.commands.setPaletteHost(null));
    // Fallback for code that only flips the signal.
    effect(() => {
      const open = this.commands.paletteOpen();
      const el = this.dlg().nativeElement;
      if (open && !el.open) this.openNow();
      else if (!open && el.open) el.close();
    });
  }

  private openNow(): void {
    const el = this.dlg().nativeElement;
    if (el.open) return;
    this.query.set('');
    this.active.set(0);
    const input = this.input().nativeElement;
    input.value = '';
    el.showModal();
    input.focus();
  }

  protected keys(binding: string): string[] {
    return formatKeys(binding);
  }

  protected onKeydown(e: KeyboardEvent): void {
    const n = this.rows().length;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      this.active.update((i) => (n ? (i + 1) % n : 0));
      this.scrollActive();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      this.active.update((i) => (n ? (i - 1 + n) % n : 0));
      this.scrollActive();
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const row = this.rows()[this.active()];
      if (row) this.execute(row.cmd);
    }
  }

  protected execute(cmd: Command): void {
    this.commands.paletteOpen.set(false);
    // Let the dialog close (and restore focus) before the command moves focus elsewhere.
    setTimeout(() => this.commands.run(cmd.id));
  }

  private scrollActive(): void {
    queueMicrotask(() => document.getElementById(`palette-opt-${this.active()}`)?.scrollIntoView({ block: 'nearest' }));
  }
}

const ORDER = ['Recent', 'Reader', 'Annotate', 'Notes', 'Study', 'Books', 'Library', 'Navigation', 'View', 'Appearance', 'Help'];
function groupRank(section: string): number {
  const i = ORDER.indexOf(section);
  return i < 0 ? ORDER.length : i;
}
