import { ChangeDetectionStrategy, Component, ElementRef, computed, effect, inject, viewChild } from '@angular/core';
import { CommandService } from '../../core/commands/command.service';
import { formatKeys } from '../../core/commands/shortcut.service';
import { IconComponent } from './icon.component';

@Component({
  selector: 'fo-shortcuts-sheet',
  imports: [IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <dialog #dlg class="modal w-[min(94vw,40rem)]" aria-labelledby="shortcuts-title" (close)="commands.shortcutsOpen.set(false)">
      <div class="flex items-center justify-between border-b border-line px-6 py-4">
        <h2 id="shortcuts-title" class="font-serif text-xl text-ink">Keyboard shortcuts</h2>
        <button type="button" class="icon-btn" aria-label="Close" (click)="commands.shortcutsOpen.set(false)">
          <fo-icon name="x" />
        </button>
      </div>
      <div class="grid max-h-[70vh] gap-x-8 gap-y-6 overflow-y-auto px-6 py-5 sm:grid-cols-2">
        @for (group of groups(); track group.name) {
          <section>
            <h3 class="mb-2 text-[11px] font-semibold uppercase tracking-wider text-ink-faint">{{ group.name }}</h3>
            <dl class="flex flex-col gap-1.5">
              @for (item of group.items; track item.title) {
                <div class="flex items-center justify-between gap-4 text-sm">
                  <dt class="text-ink">{{ item.title }}</dt>
                  <dd class="flex shrink-0 items-center gap-1">
                    @for (k of item.keys; track $index) {
                      <kbd class="kbd">{{ k }}</kbd>
                    }
                  </dd>
                </div>
              }
            </dl>
          </section>
        }
      </div>
    </dialog>
  `,
})
export class ShortcutsSheetComponent {
  protected readonly commands = inject(CommandService);
  private readonly dlg = viewChild.required<ElementRef<HTMLDialogElement>>('dlg');

  protected readonly groups = computed(() => {
    const map = new Map<string, { title: string; keys: string[] }[]>();
    for (const cmd of this.commands.commands()) {
      const binding = cmd.keys?.[0];
      if (!binding) continue;
      const list = map.get(cmd.group) ?? [];
      if (list.some((i) => i.title === cmd.title)) continue;
      list.push({ title: cmd.title, keys: formatKeys(binding) });
      map.set(cmd.group, list);
    }
    return [...map.entries()].map(([name, items]) => ({ name, items }));
  });

  constructor() {
    effect(() => {
      const el = this.dlg().nativeElement;
      if (this.commands.shortcutsOpen() && !el.open) el.showModal();
      else if (!this.commands.shortcutsOpen() && el.open) el.close();
    });
  }
}
