import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { AppCommandsService } from './core/commands/app-commands.service';
import { ShortcutService } from './core/commands/shortcut.service';
import { DbService } from './core/db/db.service';
import { CommandPaletteComponent } from './shared/ui/command-palette.component';
import { DialogHostComponent } from './shared/ui/dialog-host.component';
import { ShortcutsSheetComponent } from './shared/ui/shortcuts-sheet.component';
import { ToastHostComponent } from './shared/ui/toast-host.component';
import { CardEditorDialogComponent } from './study/components/card-editor-dialog.component';

@Component({
  selector: 'fo-root',
  imports: [RouterOutlet, ToastHostComponent, DialogHostComponent, CommandPaletteComponent, ShortcutsSheetComponent, CardEditorDialogComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'fade-in block' },
  template: `
    @if (db.outdated()) {
      <div role="alert" class="fixed inset-x-0 top-0 z-[95] flex items-center justify-center gap-3 bg-ink px-4 py-2 text-sm text-bg">
        Folio was updated in another tab.
        <button type="button" class="rounded-md bg-bg/15 px-3 py-1 font-medium hover:bg-bg/25" (click)="reload()">Reload</button>
      </div>
    }
    <router-outlet />
    <fo-toast-host />
    <fo-dialog-host />
    <fo-command-palette />
    <fo-shortcuts-sheet />
    <fo-card-editor-dialog />
  `,
})
export class App {
  protected readonly db = inject(DbService);

  constructor() {
    inject(AppCommandsService).init();
    inject(ShortcutService);
  }

  protected reload(): void {
    location.reload();
  }
}
