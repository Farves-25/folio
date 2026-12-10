import { Injectable, inject } from '@angular/core';
import { Router } from '@angular/router';
import { DialogService } from '../../shared/services/dialog.service';
import { ImportService } from '../../library/services/import.service';
import { LayoutService } from '../../layout/layout.service';
import type { Command } from './command.service';
import { CommandService } from './command.service';
import { AppStore } from '../store/app-store';
import { shelfToParam } from '../store/slices/library.selectors';
import { ThemeService } from '../theme/theme.service';
import { PomodoroService } from '../../study/pomodoro.service';
import { BackupService } from '../backup/backup.service';
import type { LibraryShelf, ThemeMode } from '../models';

/** App-wide commands: navigation, theme, import, help, and "open book" entries. */
@Injectable({ providedIn: 'root' })
export class AppCommandsService {
  private readonly commands = inject(CommandService);
  private readonly router = inject(Router);
  private readonly store = inject(AppStore);
  private readonly theme = inject(ThemeService);
  private readonly imports = inject(ImportService);
  private readonly layout = inject(LayoutService);
  private readonly dialogs = inject(DialogService);
  private readonly pomodoro = inject(PomodoroService);
  private readonly backup = inject(BackupService);

  init(): void {
    const goShelf = (shelf: LibraryShelf): void =>
      void this.router.navigate(['/library'], { queryParams: { shelf: shelfToParam(shelf) } });
    const themeCmd = (mode: ThemeMode, title: string, icon: Command['icon']): Command => ({
      id: `theme.${mode}`,
      title,
      group: 'Appearance',
      icon,
      keywords: 'theme appearance colour color',
      run: () => this.theme.setMode(mode),
    });

    this.commands.register([
      {
        id: 'app.palette',
        title: 'Command palette',
        group: 'Help',
        keys: ['mod+k'],
        allowInInputs: true,
        paletteHidden: true,
        run: () => this.commands.togglePalette(),
      },
      { id: 'app.shortcuts', title: 'Keyboard shortcuts', group: 'Help', keys: ['?'], icon: 'keyboard', run: () => this.commands.shortcutsOpen.set(true) },
      { id: 'nav.library', title: 'Go to library', group: 'Navigation', keys: ['g l'], icon: 'library', run: () => void this.router.navigate(['/library']) },
      { id: 'nav.settings', title: 'Open settings', group: 'Navigation', keys: ['g s', 'mod+,'], icon: 'settings', run: () => void this.router.navigate(['/settings']) },
      { id: 'nav.notes', title: 'Go to notes', group: 'Navigation', keys: ['g n'], icon: 'notebook', run: () => void this.router.navigate(['/notes']) },
      { id: 'nav.highlights', title: 'Go to highlights', group: 'Navigation', keys: ['g h'], icon: 'highlighter', run: () => void this.router.navigate(['/highlights']) },
      { id: 'nav.flashcards', title: 'Go to flashcards', group: 'Navigation', keys: ['g c'], icon: 'cards', run: () => void this.router.navigate(['/flashcards']) },
      { id: 'study.review', title: 'Review due flashcards', group: 'Study', icon: 'play', run: () => void this.router.navigate(['/flashcards/review']) },
      { id: 'nav.vocabulary', title: 'Go to vocabulary', group: 'Navigation', keys: ['g v'], icon: 'dictionary', run: () => void this.router.navigate(['/vocabulary']) },
      { id: 'nav.stats', title: 'Go to reading stats', group: 'Navigation', keys: ['g t'], icon: 'bar-chart', run: () => void this.router.navigate(['/stats']) },
      { id: 'study.pomodoro', title: 'Start or pause the Pomodoro timer', group: 'Study', icon: 'timer', keys: ['mod+shift+.'], allowInInputs: true, run: () => this.pomodoro.toggle() },
      { id: 'data.backup', title: 'Back up library now', group: 'Library', icon: 'download', keywords: 'backup export zip save', run: () => void this.backup.exportBackup() },
      { id: 'data.restore', title: 'Restore from backup…', group: 'Library', icon: 'upload', keywords: 'backup import zip restore', run: () => this.backup.pickAndRestore() },
      { id: 'study.pomodoro-reset', title: 'Restart the Pomodoro phase', group: 'Study', icon: 'rotate-ccw', run: () => this.pomodoro.reset() },
      { id: 'nav.favorites', title: 'Go to favorites', group: 'Navigation', keys: ['g f'], icon: 'star', run: () => goShelf({ kind: 'favorites' }) },
      { id: 'nav.recent', title: 'Go to recently opened', group: 'Navigation', keys: ['g r'], icon: 'clock', run: () => goShelf({ kind: 'recent' }) },
      { id: 'nav.finished', title: 'Go to finished books', group: 'Navigation', icon: 'check', run: () => goShelf({ kind: 'finished' }) },
      { id: 'library.import', title: 'Add PDFs…', group: 'Library', keys: ['mod+o'], icon: 'upload', keywords: 'import upload open file', run: () => this.imports.pick() },
      {
        id: 'library.new-collection',
        title: 'New collection…',
        group: 'Library',
        keys: ['shift+n'],
        icon: 'folder-plus',
        run: () => void this.newCollection(),
      },
      {
        id: 'view.sidebar',
        title: 'Toggle sidebar',
        group: 'View',
        keys: ['mod+b'],
        icon: 'panel-left',
        when: () => !this.router.url.startsWith('/read/'),
        run: () => {
          if (this.layout.isDesktop()) this.store.ui.togglePanel('appSidebar');
          else this.layout.mobileNavOpen.update((o) => !o);
        },
      },
      { id: 'theme.cycle', title: 'Cycle theme', group: 'Appearance', keys: ['shift+t'], icon: 'palette', run: () => this.theme.cycle() },
      { id: 'theme.toggle-dark', title: 'Toggle dark mode', group: 'Appearance', keys: ['shift+d'], icon: 'moon', run: () => this.theme.toggleDark() },
      themeCmd('system', 'Theme: match system', 'monitor'),
      themeCmd('light', 'Theme: light', 'sun'),
      themeCmd('dark', 'Theme: dark', 'moon'),
      themeCmd('sepia', 'Theme: sepia', 'scroll'),
    ]);

    // Dynamic entries: every book and collection is reachable from the palette.
    this.commands.register(() => [
      ...this.store.library.books().map<Command>((b) => ({
        id: `book.open.${b.id}`,
        title: b.title,
        hint: b.author,
        group: 'Books',
        icon: 'book-open',
        keywords: `${b.author} ${b.tags.join(' ')} open read`,
        run: () => void this.router.navigate(['/read', b.id]),
      })),
      ...this.store.library.collections().map<Command>((c) => ({
        id: `collection.open.${c.id}`,
        title: `Collection: ${c.name}`,
        group: 'Navigation',
        icon: 'folder',
        run: () => goShelf({ kind: 'collection', id: c.id }),
      })),
    ]);
  }

  private async newCollection(): Promise<void> {
    const name = await this.dialogs.prompt({ title: 'New collection', label: 'Name', placeholder: 'e.g. Philosophy', confirmLabel: 'Create' });
    if (!name) return;
    const id = this.store.library.createCollection(name);
    void this.router.navigate(['/library'], { queryParams: { shelf: shelfToParam({ kind: 'collection', id }) } });
  }
}
