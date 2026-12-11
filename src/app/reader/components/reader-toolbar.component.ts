import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  computed,
  inject,
  viewChild,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { CommandService } from '../../core/commands/command.service';
import { BookEditorService } from '../../library/services/book-editor.service';
import { IconComponent } from '../../shared/ui/icon.component';
import { type MenuEntry, MenuComponent } from '../../shared/ui/menu.component';
import { PopoverComponent } from '../../shared/ui/popover.component';
import { ReaderController, ZOOM_STEPS } from '../reader-controller';
import { ReaderSession } from '../reader-session';
import { AppStore } from '../../core/store/app-store';
import { AnnotationExportService } from '../../annotations/export/annotation-export.service';
import { ReaderChrome } from '../services/reader-chrome.service';
import { ViewOptionsComponent } from './view-options.component';
import { AiService } from '../../ai/ai.service';
import { PomodoroWidgetComponent } from '../../study/components/pomodoro-widget.component';
import { PomodoroService } from '../../study/pomodoro.service';
import { Router } from '@angular/router';

@Component({
  selector: 'fo-reader-toolbar',
  imports: [RouterLink, IconComponent, MenuComponent, PopoverComponent, ViewOptionsComponent, PomodoroWidgetComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block' },
  template: `
    <div class="flex h-14 items-center gap-1 px-2 sm:gap-2 sm:px-3">
      <a routerLink="/library" class="icon-btn" aria-label="Back to library" title="Library (G L)">
        <fo-icon name="arrow-left" />
      </a>
      <button
        type="button"
        class="icon-btn"
        [disabled]="!ready()"
        [attr.aria-pressed]="chrome.sidebar().open"
        aria-label="Toggle sidebar"
        title="Sidebar (Ctrl+B)"
        (click)="chrome.toggleSidebar()"
      >
        <fo-icon name="panel-left" />
      </button>

      <div class="min-w-0 flex-1 px-1 sm:px-2">
        <h1 class="truncate font-serif text-[15px] leading-tight font-medium text-ink sm:text-base">
          {{ ctrl.book()?.title }}
        </h1>
        <p class="truncate text-xs text-ink-muted">{{ subtitle() }}</p>
      </div>

      @if (ready()) {
        <fo-popover
          label="Go to page"
          [text]="pageLabel()"
          triggerClass="btn-ghost h-8 px-2.5 tabular-nums"
          align="center"
        >
          <form class="flex w-56 flex-col gap-3 p-3" (submit)="$event.preventDefault(); goTo()">
            <label class="flex flex-col gap-1.5 text-xs text-ink-muted">
              Go to page (1–{{ session.numPages() }})
              <input
                #pageInput
                type="number"
                class="field"
                min="1"
                [max]="session.numPages()"
                [value]="ctrl.page()"
                autofocus
              />
            </label>
            <button type="submit" class="btn-primary">Go</button>
          </form>
        </fo-popover>

        <div class="hidden items-center lg:flex">
          <button
            type="button"
            class="icon-btn"
            aria-label="Zoom out"
            title="Zoom out (Ctrl −)"
            (click)="ctrl.zoomStep(-1)"
          >
            <fo-icon name="zoom-out" />
          </button>
          <fo-menu
            label="Zoom"
            [entries]="zoomMenu"
            [text]="zoomLabel()"
            icon="chevron-down"
            [iconSize]="14"
            triggerClass="btn-ghost h-8 min-w-[4.5rem] px-2 tabular-nums flex-row-reverse"
            align="end"
          />
          <button
            type="button"
            class="icon-btn"
            aria-label="Zoom in"
            title="Zoom in (Ctrl +)"
            (click)="ctrl.zoomStep(1)"
          >
            <fo-icon name="zoom-in" />
          </button>
        </div>

        <fo-popover label="View options" icon="sliders">
          <fo-view-options />
        </fo-popover>
        <button
          type="button"
          class="icon-btn"
          aria-label="Search in book"
          title="Search (Ctrl+F)"
          (click)="chrome.openSearch()"
        >
          <fo-icon name="search" />
        </button>
        <button
          type="button"
          class="icon-btn"
          [attr.aria-pressed]="ctrl.isBookmarked()"
          [attr.aria-label]="ctrl.isBookmarked() ? 'Remove bookmark' : 'Bookmark this page'"
          title="Bookmark (B)"
          (click)="ctrl.toggleBookmark()"
        >
          <fo-icon name="bookmark" [filled]="ctrl.isBookmarked()" />
        </button>
      }
      @if (ready()) {
        <button
          type="button"
          class="icon-btn"
          [attr.aria-pressed]="chrome.toolsOpen() || toolActive()"
          aria-label="Annotation tools"
          title="Annotate (A)"
          (click)="chrome.toggleTools()"
        >
          <fo-icon name="pen" />
        </button>
        <button
          type="button"
          class="icon-btn"
          [attr.aria-pressed]="notesOpen()"
          aria-label="Notes"
          title="Notes (Shift+N)"
          (click)="toggleNotes()"
        >
          <fo-icon name="notebook" />
        </button>
        @if (ai.settings().enabled) {
          <button type="button" class="icon-btn" [attr.aria-pressed]="ai.open()" aria-label="AI study help" title="Ask Claude (Shift+I)" (click)="ai.open() ? ai.close() : ai.open.set(true)">
            <fo-icon name="sparkles" />
          </button>
        }
        <fo-pomodoro-widget class="hidden lg:inline-flex" [bookId]="ctrl.bookId()" />
      }
      <ng-content />
      <button
        type="button"
        class="icon-btn hidden lg:inline-flex"
        [attr.aria-pressed]="chrome.focusMode()"
        aria-label="Focus mode"
        title="Focus mode (F)"
        (click)="chrome.toggleFocusMode()"
      >
        <fo-icon name="focus" />
      </button>
      <button
        type="button"
        class="icon-btn hidden lg:inline-flex"
        [attr.aria-label]="chrome.fullscreen() ? 'Exit full screen' : 'Full screen'"
        title="Full screen (Shift+F)"
        (click)="chrome.toggleFullscreen()"
      >
        <fo-icon [name]="chrome.fullscreen() ? 'minimize' : 'maximize'" />
      </button>
      <fo-menu label="More" [entries]="moreMenu" />
    </div>
  `,
})
export class ReaderToolbarComponent {
  protected readonly ctrl = inject(ReaderController);
  protected readonly session = inject(ReaderSession);
  private readonly store = inject(AppStore);
  private readonly exporter = inject(AnnotationExportService);
  protected readonly ready = computed(() => this.session.status() === 'ready');
  protected readonly toolActive = computed(() => this.store.annotations.tool().active !== 'select');
  protected readonly chrome = inject(ReaderChrome);
  private readonly commands = inject(CommandService);
  private readonly editor = inject(BookEditorService);
  private readonly pageInput = viewChild<ElementRef<HTMLInputElement>>('pageInput');
  protected readonly ai = inject(AiService);
  private readonly router = inject(Router);
  private readonly pomodoro = inject(PomodoroService);
  protected readonly notesOpen = computed(() => this.store.ui.state().panels.notesPanel.open);

  protected toggleNotes(): void {
    this.store.ui.togglePanel('notesPanel');
  }

  /** Extra menu entries contributed by other features (export, AI…). */
  extraMenu: (() => readonly MenuEntry[]) | null = null;

  protected readonly subtitle = computed(() => {
    const chapter = this.ctrl.chapter();
    const book = this.ctrl.book();
    return chapter?.title ?? book?.author ?? '';
  });

  protected readonly pageLabel = computed(() => {
    const v = this.ctrl.visible();
    const n = this.session.numPages();
    if (!n) return '–';
    const first = v[0] ?? this.ctrl.page();
    const last = v[v.length - 1] ?? first;
    return `${first === last ? first : `${first}–${last}`} / ${n}`;
  });

  protected readonly zoomLabel = computed(() => {
    const z = this.ctrl.zoom();
    if (z.mode === 'fit-page') return 'Page';
    if (z.mode === 'fit-width') return 'Width';
    return `${Math.round(this.ctrl.zoomPercent() * 100)}%`;
  });

  protected readonly zoomMenu = (): readonly MenuEntry[] => [
    {
      label: 'Fit page',
      checked: this.ctrl.zoom().mode === 'fit-page',
      run: () => this.ctrl.setZoom('fit-page'),
      hint: 'Ctrl 0',
    },
    {
      label: 'Fit width',
      checked: this.ctrl.zoom().mode === 'fit-width',
      run: () => this.ctrl.setZoom('fit-width'),
    },
    { kind: 'separator' },
    ...[0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4]
      .filter((s) => (ZOOM_STEPS as readonly number[]).includes(s))
      .map<MenuEntry>((s) => ({
        label: `${Math.round(s * 100)}%`,
        checked: this.ctrl.zoom().mode === 'custom' && Math.abs(this.ctrl.zoomPercent() - s) < 0.01,
        run: () => this.ctrl.setZoom('custom', s),
      })),
  ];

  protected readonly moreMenu = (): readonly MenuEntry[] => {
    const id = this.ctrl.bookId();
    // Below 1024px (tablet portrait) the zoom, timer, focus and full-screen buttons live here.
    const compact: readonly MenuEntry[] = this.chrome.layout.isDesktop()
      ? []
      : [
          { label: 'Zoom in', icon: 'zoom-in', run: () => this.ctrl.zoomStep(1) },
          { label: 'Zoom out', icon: 'zoom-out', run: () => this.ctrl.zoomStep(-1) },
          { label: 'Fit whole page', icon: 'maximize', checked: this.ctrl.zoom().mode === 'fit-page', run: () => this.ctrl.setZoom('fit-page') },
          { kind: 'separator' },
          { label: this.pomodoro.state().status === 'running' ? 'Pause Pomodoro timer' : 'Start Pomodoro timer', icon: 'timer', run: () => this.pomodoro.toggle(id) },
          { label: this.chrome.focusMode() ? 'Leave focus mode' : 'Focus mode', icon: 'focus', run: () => this.chrome.toggleFocusMode() },
          { label: this.chrome.fullscreen() ? 'Exit full screen' : 'Full screen', icon: this.chrome.fullscreen() ? 'minimize' : 'maximize', run: () => this.chrome.toggleFullscreen() },
          { kind: 'separator' },
        ];
    return [
      ...compact,
      ...(this.extraMenu?.() ?? []),
      { label: 'Export annotations…', icon: 'download', run: () => this.exporter.open() },
      { label: 'Flashcards for this book', icon: 'cards', run: () => void this.router.navigate(['/flashcards'], { queryParams: { book: id } }) },
      { label: 'Notebook for this book', icon: 'notebook', run: () => void this.router.navigate(['/notes'], { queryParams: { nb: id } }) },
      { label: 'Print…', icon: 'printer', run: () => this.exporter.open() },
      { kind: 'separator' },
      { label: 'Book details…', icon: 'pencil', run: () => this.editor.open(id) },
      { label: 'Contents', icon: 'list-tree', run: () => this.chrome.openTab('outline') },
      {
        label: 'Page thumbnails',
        icon: 'layout-grid',
        run: () => this.chrome.openTab('thumbnails'),
      },
      { kind: 'separator' },
      {
        label: 'Keyboard shortcuts',
        icon: 'keyboard',
        hint: '?',
        run: () => this.commands.shortcutsOpen.set(true),
      },
    ];
  };

  protected goTo(): void {
    const v = Number(this.pageInput()?.nativeElement.value);
    if (Number.isFinite(v) && v >= 1) this.ctrl.goTo(v, { push: true });
    (document.activeElement as HTMLElement | null)?.blur();
    document
      .querySelectorAll<HTMLElement>('[popover]:popover-open')
      .forEach((p) => p.hidePopover());
  }
}
