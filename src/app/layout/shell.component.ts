import { ChangeDetectionStrategy, Component, DOCUMENT, computed, inject, signal } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { AppStore } from '../core/store/app-store';
import { PANEL_LIMITS } from '../core/store/slices/ui.store';
import { EditBookDialogComponent } from '../library/components/edit-book-dialog.component';
import { ImportTrayComponent } from '../library/components/import-tray.component';
import { ImportService, isPdfFile } from '../library/services/import.service';
import { IconComponent } from '../shared/ui/icon.component';
import { ResizeHandleDirective } from '../shared/ui/resize-handle.directive';
import { AppSidebarComponent } from './app-sidebar.component';
import { LayoutService } from './layout.service';

function hasFiles(e: DragEvent): boolean {
  return !!e.dataTransfer?.types.includes('Files');
}

/** Frame for every page except the reader: sidebar, content, import UI. */
@Component({
  selector: 'fo-shell',
  imports: [RouterOutlet, AppSidebarComponent, ImportTrayComponent, EditBookDialogComponent, IconComponent, ResizeHandleDirective],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: 'block',
    '(document:dragenter)': 'onDragEnter($event)',
    '(document:dragover)': 'onDragOver($event)',
    '(document:dragleave)': 'onDragLeave($event)',
    '(document:drop)': 'onDrop($event)',
    '(document:paste)': 'onPaste($event)',
  },
  template: `
    <a
      href="#main"
      class="sr-only z-[80] rounded-lg bg-accent px-4 py-2 text-accent-ink focus:not-sr-only focus:fixed focus:top-3 focus:left-3"
      (click)="focusMain($event)"
      >Skip to content</a
    >
    <div class="flex h-dvh overflow-hidden">
      @if (panel().open) {
        <aside
          class="relative hidden shrink-0 border-r border-line bg-surface-sunken lg:block"
          [style.width.px]="panel().width"
          aria-label="Sidebar"
        >
          <fo-app-sidebar />
          <div
            foResizeHandle
            [width]="panel().width"
            [min]="limits.min"
            [max]="limits.max"
            label="Resize sidebar"
            (resized)="ui.setPanelWidth('appSidebar', $event)"
            (reset)="ui.setPanelWidth('appSidebar', 248)"
            class="absolute top-0 -right-1 z-10 h-full w-2 cursor-col-resize after:absolute after:inset-y-0 after:left-1/2 after:w-px after:bg-transparent after:transition-colors hover:after:bg-accent focus-visible:after:bg-accent"
          ></div>
        </aside>
      } @else {
        <button
          type="button"
          class="icon-btn fixed top-3 left-3 z-30 hidden border border-line bg-surface-raised shadow-sm lg:inline-flex"
          aria-label="Show sidebar"
          title="Show sidebar"
          (click)="ui.setPanelOpen('appSidebar', true)"
        >
          <fo-icon name="panel-left" />
        </button>
      }

      @if (layout.mobileNavOpen()) {
        <div class="fade-in fixed inset-0 z-40 bg-black/30 backdrop-blur-[2px] lg:hidden" (click)="layout.mobileNavOpen.set(false)" aria-hidden="true"></div>
        <aside
          class="drawer-in fixed inset-y-0 left-0 z-50 w-[min(84vw,18rem)] border-r border-line bg-surface-sunken shadow-lg lg:hidden"
          aria-label="Navigation"
          (keydown.escape)="layout.mobileNavOpen.set(false)"
        >
          <fo-app-sidebar />
        </aside>
      }

      <main id="main" tabindex="-1" class="min-w-0 flex-1 overflow-y-auto outline-none" [class.lg:pl-12]="!panel().open">
        <router-outlet />
      </main>
    </div>

    @if (dragging()) {
      <div class="fade-in pointer-events-none fixed inset-0 z-[90] flex items-center justify-center bg-bg/80 p-6 backdrop-blur-sm" aria-hidden="true">
        <div class="flex h-full max-h-[32rem] w-full max-w-3xl flex-col items-center justify-center gap-4 rounded-3xl border-2 border-dashed border-accent bg-accent-soft text-center">
          <fo-icon name="upload" [size]="40" class="text-accent" />
          <p class="font-serif text-2xl text-ink">Drop to add to your library</p>
          <p class="text-sm text-ink-muted">PDF files only. They stay on this device.</p>
        </div>
      </div>
    }

    <fo-import-tray />
    <fo-edit-book-dialog />
  `,
  styles: `
    .drawer-in {
      animation: drawer-in 260ms var(--ease-out-soft);
    }
    @keyframes drawer-in {
      from {
        transform: translateX(-100%);
      }
    }
  `,
})
export class ShellComponent {
  protected readonly ui = inject(AppStore).ui;
  protected readonly layout = inject(LayoutService);
  private readonly imports = inject(ImportService);
  private readonly doc = inject(DOCUMENT);
  protected readonly limits = PANEL_LIMITS.appSidebar;
  protected readonly panel = computed(() => this.ui.panels().appSidebar);

  protected readonly dragging = signal(false);
  private dragDepth = 0;

  protected focusMain(e: Event): void {
    e.preventDefault();
    this.doc.getElementById('main')?.focus();
  }

  protected onDragEnter(e: DragEvent): void {
    if (!hasFiles(e)) return;
    e.preventDefault();
    this.dragDepth++;
    this.dragging.set(true);
  }

  protected onDragOver(e: DragEvent): void {
    if (!hasFiles(e)) return;
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
  }

  protected onDragLeave(e: DragEvent): void {
    if (!hasFiles(e)) return;
    this.dragDepth = Math.max(0, this.dragDepth - 1);
    if (this.dragDepth === 0) this.dragging.set(false);
  }

  protected onDrop(e: DragEvent): void {
    if (!hasFiles(e)) return;
    e.preventDefault();
    this.dragDepth = 0;
    this.dragging.set(false);
    const files = [...(e.dataTransfer?.files ?? [])];
    if (files.length) this.imports.import(files);
  }

  protected onPaste(e: ClipboardEvent): void {
    const target = e.target;
    if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || (target instanceof HTMLElement && target.isContentEditable)) return;
    const files = [...(e.clipboardData?.files ?? [])].filter(isPdfFile);
    if (!files.length) return;
    e.preventDefault();
    this.imports.import(files);
  }
}
