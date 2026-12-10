import { DestroyRef, Injectable, computed, inject, signal } from '@angular/core';
import type { IconName } from '../../shared/ui/icon.component';
import { UiStore } from '../store/slices/ui.store';

export type CommandGroup = 'Navigation' | 'Library' | 'Books' | 'Reader' | 'Annotate' | 'Notes' | 'Study' | 'View' | 'Appearance' | 'Help';

export interface Command {
  readonly id: string;
  readonly title: string;
  readonly group: CommandGroup;
  /** Bindings such as "mod+k", "shift+?", "g l" (sequence). The first is shown in UI. */
  readonly keys?: readonly string[];
  readonly icon?: IconName;
  /** Extra words for palette search. */
  readonly keywords?: string;
  readonly hint?: string;
  /** Hide from the palette (shortcut only). */
  readonly paletteHidden?: boolean;
  /** When false the command is neither listed nor triggered. */
  readonly when?: () => boolean;
  /** Key bindings that should fire even while typing in a field. */
  readonly allowInInputs?: boolean;
  readonly run: () => void;
}

type CommandSource = () => readonly Command[];

/**
 * Registry of every user-facing action. Feeds the command palette (Ctrl/Cmd+K),
 * the keyboard-shortcut dispatcher and the shortcuts help sheet.
 */
@Injectable({ providedIn: 'root' })
export class CommandService {
  private readonly ui = inject(UiStore);
  private readonly sources = signal<readonly CommandSource[]>([]);

  readonly paletteOpen = signal(false);
  /** Set by the palette component so it can open synchronously inside the key handler. */
  private paletteHost: (() => void) | null = null;
  readonly shortcutsOpen = signal(false);

  readonly commands = computed(() => {
    const out: Command[] = [];
    const seen = new Set<string>();
    for (const source of this.sources()) {
      for (const cmd of source()) {
        if (seen.has(cmd.id)) continue;
        seen.add(cmd.id);
        out.push(cmd);
      }
    }
    return out;
  });

  /**
   * Register a static list or a reactive source. When called in an injection
   * context the registration is removed with the owner (e.g. a page component).
   */
  register(source: readonly Command[] | CommandSource, destroyRef?: DestroyRef): () => void {
    const fn: CommandSource = typeof source === 'function' ? source : () => source;
    this.sources.update((list) => [...list, fn]);
    const unregister = (): void => this.sources.update((list) => list.filter((s) => s !== fn));
    destroyRef?.onDestroy(unregister);
    return unregister;
  }

  /** @internal Registered by CommandPaletteComponent. */
  setPaletteHost(open: (() => void) | null): void {
    this.paletteHost = open;
  }

  /**
   * Open synchronously: keys typed straight after Ctrl/Cmd+K must land in the
   * palette input, not in whatever had focus before the next render.
   */
  togglePalette(): void {
    if (this.paletteOpen()) {
      this.paletteOpen.set(false);
      return;
    }
    this.paletteOpen.set(true);
    this.paletteHost?.();
  }

  available(): Command[] {
    return this.commands().filter((c) => !c.when || c.when());
  }

  run(id: string): boolean {
    const cmd = this.commands().find((c) => c.id === id);
    if (!cmd || (cmd.when && !cmd.when())) return false;
    if (!cmd.paletteHidden) this.ui.recordCommand(id);
    cmd.run();
    return true;
  }
}
