import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  type OnDestroy,
  computed,
  effect,
  inject,
  input,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { Title } from '@angular/platform-browser';
import { NgTemplateOutlet } from '@angular/common';
import { RouterLink } from '@angular/router';
import { CommandService, type Command } from '../core/commands/command.service';
import type { PageTheme, ReadingMode } from '../core/models';
import { AppStore } from '../core/store/app-store';
import { PANEL_LIMITS } from '../core/store/slices/ui.store';
import { EditBookDialogComponent } from '../library/components/edit-book-dialog.component';
import { AnnotationService } from '../annotations/annotation.service';
import { AnnotationPopoverComponent } from '../annotations/components/annotation-popover.component';
import { AnnotationToolsComponent } from '../annotations/components/annotation-tools.component';
import { ExportDialogComponent } from '../annotations/components/export-dialog.component';
import { SelectionToolbarComponent } from '../annotations/components/selection-toolbar.component';
import { AnnotationExportService } from '../annotations/export/annotation-export.service';
import type { AnnotationToolId } from '../core/models';
import { IconComponent } from '../shared/ui/icon.component';
import { ResizeHandleDirective } from '../shared/ui/resize-handle.directive';
import { PasswordGateComponent } from './components/password-gate.component';
import { ReaderFooterComponent } from './components/reader-footer.component';
import { ReaderSidebarComponent } from './components/reader-sidebar.component';
import { ReaderToolbarComponent } from './components/reader-toolbar.component';
import { ReaderController } from './reader-controller';
import { ReaderSession } from './reader-session';
import { PAGE_FILTER_ID, ReaderAppearance } from './services/reader-appearance.service';
import { ReaderChrome } from './services/reader-chrome.service';
import { SearchService } from './services/search.service';
import { BookViewComponent } from './views/book-view.component';
import { ScrollViewComponent } from './views/scroll-view.component';
import { AiPanelComponent } from '../ai/ai-panel.component';
import { AiService } from '../ai/ai.service';
import { NotesPanelComponent } from '../notes/components/notes-panel.component';
import { NotesService } from '../notes/notes.service';
import { DictionaryCardComponent } from '../study/components/dictionary-card.component';
import { DictionaryService } from '../study/dictionary.service';
import { FlashcardService } from '../study/flashcards.service';
import { ReadingTracker } from '../study/reading-tracker';
import type { SelectionAction } from '../annotations/components/selection-toolbar.component';

const MODES: readonly ReadingMode[] = ['book', 'scroll', 'single'];
const PAGE_THEMES: readonly PageTheme[] = ['normal', 'sepia', 'dark'];

/**
 * The reading room: toolbar, sidebar, the active reading view and the
 * progress footer. Owns the per-book services (session, controller, search).
 */
@Component({
  selector: 'fo-reader-page',
  imports: [
    NgTemplateOutlet,
    RouterLink,
    IconComponent,
    ResizeHandleDirective,
    ReaderToolbarComponent,
    ReaderFooterComponent,
    ReaderSidebarComponent,
    PasswordGateComponent,
    BookViewComponent,
    ScrollViewComponent,
    EditBookDialogComponent,
    AnnotationToolsComponent,
    SelectionToolbarComponent,
    AnnotationPopoverComponent,
    ExportDialogComponent,
    NotesPanelComponent,
    DictionaryCardComponent,
    AiPanelComponent,
  ],
  providers: [ReaderSession, ReaderController, SearchService, ReaderChrome, AnnotationExportService, AiService, ReadingTracker],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: 'reader-root block h-dvh overflow-hidden bg-bg',
    '[class.focus-mode]': 'chrome.focusMode()',
    '(pointermove)': 'onPointerMove($event)',
    '(pointerdown)': 'onPointerDown($event)',
    '(keydown)': 'chrome.poke()',
  },
  template: `
    <svg width="0" height="0" class="absolute" aria-hidden="true" focusable="false">
      <filter [id]="filterId" color-interpolation-filters="sRGB">
        <feColorMatrix type="matrix" [attr.values]="appearance.matrix()" />
      </filter>
    </svg>

    <div class="flex h-full flex-col">
      <header
        class="reader-chrome top z-30 shrink-0 border-b border-line bg-surface/90 backdrop-blur-md"
        [class.chrome-hidden]="chromeHidden()"
        (pointerenter)="chromePointer($event, true)"
        (pointerleave)="chromePointer($event, false)"
        (pointerdown)="chrome.poke()"
        (focusin)="chromeFocus($event)"
        (focusout)="chrome.poke()"
      >
        <fo-reader-toolbar />
      </header>

      <div class="relative flex min-h-0 flex-1">
        @if (chrome.sidebar().open && status() === 'ready') {
          @if (!chrome.layout.isDesktop()) {
            <div class="fade-in absolute inset-0 z-30 bg-black/25" (click)="chrome.closeSidebar()" aria-hidden="true"></div>
          }
          <aside
            class="reader-sidebar z-30 shrink-0 border-r border-line bg-surface"
            [class.absolute]="!chrome.layout.isDesktop()"
            [class.inset-y-0]="!chrome.layout.isDesktop()"
            [class.left-0]="!chrome.layout.isDesktop()"
            [class.shadow-lg]="!chrome.layout.isDesktop()"
            [class.relative]="chrome.layout.isDesktop()"
            [style.width.px]="chrome.layout.isDesktop() ? chrome.sidebar().width : 300"
            aria-label="Book navigation"
            (keydown.escape)="!chrome.layout.isDesktop() && chrome.closeSidebar()"
          >
            <fo-reader-sidebar />
            @if (chrome.layout.isDesktop()) {
              <div
                foResizeHandle
                [width]="chrome.sidebar().width"
                [min]="limits.readerSidebar.min"
                [max]="limits.readerSidebar.max"
                label="Resize sidebar"
                (resized)="store.ui.setPanelWidth('readerSidebar', $event)"
                (reset)="store.ui.setPanelWidth('readerSidebar', 280)"
                class="resize-handle -right-1"
              ></div>
            }
          </aside>
        }

        <main id="main" class="reader-desk relative min-w-0 flex-1" aria-label="Book">
          @switch (status()) {
            @case ('ready') {
              @switch (ctrl.mode()) {
                @case ('scroll') {
                  <fo-scroll-view />
                }
                @default {
                  <fo-book-view [animated]="ctrl.mode() === 'book'" />
                }
              }
              @if (railVisible()) {
                <fo-annotation-tools />
              }
              @if (session.scanned() && !scanDismissed()) {
                <div class="fade-in absolute bottom-3 left-1/2 z-10 flex -translate-x-1/2 items-center gap-2 rounded-full border border-line bg-surface-raised/95 py-1.5 pr-1.5 pl-3.5 text-xs text-ink-muted shadow-md">
                  <fo-icon name="scan" [size]="14" />
                  Scanned PDF: text can't be selected or searched. Use area highlights instead.
                  <button type="button" class="icon-btn h-6 w-6" aria-label="Dismiss" (click)="scanDismissed.set(true)"><fo-icon name="x" [size]="13" /></button>
                </div>
              }
            }
            @case ('locked') {
              <fo-password-gate [title]="ctrl.book()?.title ?? ''" [wrong]="session.wrongPassword()" [busy]="unlocking()" (unlock)="unlock($event)" />
            }
            @case ('missing') {
              <ng-container *ngTemplateOutlet="problem; context: { title: 'The PDF file is missing', text: 'Its data is no longer in this browser\\'s storage. Delete the book and add the file again.' }" />
            }
            @case ('notfound') {
              <ng-container *ngTemplateOutlet="problem; context: { title: 'Book not found', text: 'It may have been deleted, possibly in another tab.' }" />
            }
            @case ('error') {
              <ng-container *ngTemplateOutlet="problem; context: { title: 'This PDF could not be opened', text: session.errorMessage() }" />
            }
            @default {
              <div class="flex h-full items-center justify-center gap-6 p-10" aria-busy="true" aria-label="Opening book">
                <div class="skeleton hidden aspect-[3/4] h-[70%] max-h-[640px] rounded-sm shadow-md lg:block"></div>
                <div class="skeleton aspect-[3/4] h-[70%] max-h-[640px] rounded-sm shadow-md"></div>
              </div>
            }
          }
        </main>

        @if (notesOpen() && status() === 'ready') {
          <aside
            class="notes-aside z-30 shrink-0 border-l border-line bg-surface"
            [class.absolute]="!chrome.layout.isDesktop()"
            [class.inset-y-0]="!chrome.layout.isDesktop()"
            [class.right-0]="!chrome.layout.isDesktop()"
            [class.shadow-lg]="!chrome.layout.isDesktop()"
            [class.relative]="chrome.layout.isDesktop()"
            [style.width]="chrome.layout.isDesktop() ? store.ui.state().panels.notesPanel.width + 'px' : 'min(100vw, 26rem)'"
            aria-label="Notes"
          >
            <fo-notes-panel [bookId]="ctrl.bookId()" (closed)="store.ui.setPanelOpen('notesPanel', false)" />
            @if (chrome.layout.isDesktop()) {
              <div
                foResizeHandle
                [width]="store.ui.state().panels.notesPanel.width"
                [min]="limits.notesPanel.min"
                [max]="limits.notesPanel.max"
                [direction]="-1"
                label="Resize notes"
                (resized)="store.ui.setPanelWidth('notesPanel', $event)"
                (reset)="store.ui.setPanelWidth('notesPanel', 420)"
                class="resize-handle -left-1"
              ></div>
            }
          </aside>
        }
      </div>

      @if (status() === 'ready') {
        <footer
          class="reader-chrome bottom z-30 shrink-0 border-t border-line bg-surface/90 backdrop-blur-md"
          [class.chrome-hidden]="chromeHidden()"
          (pointerenter)="chromePointer($event, true)"
          (pointerleave)="chromePointer($event, false)"
          (pointerdown)="chrome.poke()"
          (focusin)="chromeFocus($event)"
          (focusout)="chrome.poke()"
        >
          <fo-reader-footer />
        </footer>
      }
    </div>

    <div class="sr-only" aria-live="polite" aria-atomic="true">{{ ctrl.announcement() }}</div>
    <fo-edit-book-dialog />
    @if (status() === 'ready') {
      <fo-selection-toolbar />
      <fo-annotation-popover />
      <fo-dictionary-card />
      <fo-ai-panel />
    }
    <fo-export-dialog />

    <ng-template #problem let-title="title" let-text="text">
      <div class="flex h-full flex-col items-center justify-center gap-4 p-8 text-center">
        <fo-icon name="alert" [size]="32" class="text-ink-faint" />
        <div>
          <h2 class="font-serif text-2xl text-ink">{{ title }}</h2>
          <p class="mx-auto mt-2 max-w-sm text-sm leading-relaxed text-ink-muted">{{ text }}</p>
        </div>
        <a routerLink="/library" class="btn-secondary"><fo-icon name="arrow-left" [size]="16" /> Back to library</a>
      </div>
    </ng-template>
  `,
})
export class ReaderPage implements OnDestroy {
  protected readonly store = inject(AppStore);
  protected readonly session = inject(ReaderSession);
  protected readonly ctrl = inject(ReaderController);
  protected readonly chrome = inject(ReaderChrome);
  protected readonly appearance = inject(ReaderAppearance);
  private readonly search = inject(SearchService);
  private readonly annotations = inject(AnnotationService);
  private readonly exporter = inject(AnnotationExportService);
  private readonly commands = inject(CommandService);
  private readonly title = inject(Title);
  private readonly destroyRef = inject(DestroyRef);
  private readonly ai = inject(AiService);
  private readonly notes = inject(NotesService);
  private readonly dict = inject(DictionaryService);
  private readonly cards = inject(FlashcardService);
  private readonly selectionToolbar = viewChild(SelectionToolbarComponent);
  protected readonly notesOpen = computed(() => this.store.ui.state().panels.notesPanel.open);

  /** Route parameter and `?page=` query parameter, bound by the router. */
  readonly bookId = input.required<string>();
  readonly page = input<string | undefined>(undefined);

  protected readonly filterId = PAGE_FILTER_ID;
  protected readonly limits = PANEL_LIMITS;
  protected readonly unlocking = signal(false);
  protected readonly scanDismissed = signal(false);
  protected readonly status = computed(() => (this.ctrl.bookId() && !this.ctrl.book() ? 'notfound' : this.session.status()));
  protected readonly railVisible = computed(() => this.chrome.toolsOpen() || this.store.annotations.tool().active !== 'select');
  private lastPointerDown = 0;
  protected readonly chromeHidden = computed(() => this.chrome.focusMode() && !this.chrome.chromeVisible());

  private openedId = '';

  constructor() {
    inject(ReadingTracker);

    // Feature actions on selected text.
    effect(() => {
      const bar = this.selectionToolbar();
      const actions: SelectionAction[] = [];
      if (this.store.settings.dictionary().enabled) {
        actions.push({
          id: 'define',
          icon: 'dictionary',
          label: 'Define word',
          run: (c) => void this.dict.open(c.text, { x: c.rect.left + c.rect.width / 2, y: c.rect.bottom }, { bookId: this.ctrl.bookId(), page: c.parts[0]?.page ?? null, context: c.sentence }),
        });
      }
      actions.push(
        {
          id: 'flashcard',
          icon: 'cards',
          label: 'Create flashcard',
          run: (c) => {
            const a = c.highlight()[0];
            if (a) this.cards.fromAnnotation(a);
          },
        },
        {
          id: 'quote',
          icon: 'quote',
          label: 'Highlight and quote in notes',
          run: (c) => {
            const a = c.highlight()[0];
            if (!a) return;
            this.store.ui.setPanelOpen('notesPanel', true);
            this.notes.quote(a);
          },
        },
      );
      if (this.ai.settings().enabled) {
        actions.push({ id: 'explain', icon: 'sparkles', label: 'Explain with Claude', run: (c) => void this.ai.start('explain', c.text) });
      }
      untracked(() => bar?.actions.set(actions));
    });

    // Open (or switch) the book named in the URL.
    effect(() => {
      const id = this.bookId();
      untracked(() => {
        if (id === this.openedId) return;
        this.openedId = id;
        this.ctrl.bookId.set(id);
        this.search.clear();
        const book = this.store.library.book(id);
        if (!book) return;
        const reading = this.store.settings.reading();
        this.store.reader.open(id, { mode: reading.defaultMode, layout: reading.layout });
        this.store.library.markOpened(id);
        this.title.setTitle(`${book.title} · Folio`);
        const urlPage = Number(this.page());
        void this.session.open(book).then(() => this.afterOpen(Number.isFinite(urlPage) && urlPage > 0 ? urlPage : null));
      });
    });

    // Browser Back/Forward change ?page=.
    effect(() => {
      const p = Number(this.page());
      untracked(() => {
        if (this.session.status() === 'ready' && Number.isFinite(p) && p > 0) this.ctrl.applyUrlPage(p);
      });
    });

    this.registerCommands();
  }

  ngOnDestroy(): void {
    if (this.chrome.fullscreen()) void document.exitFullscreen().catch(() => undefined);
  }

  private afterOpen(urlPage: number | null): void {
    if (this.session.status() !== 'ready') return;
    if (urlPage !== null) this.ctrl.applyUrlPage(urlPage);
    this.ctrl.goTo(this.ctrl.page());
    this.ctrl.syncUrl(this.ctrl.page(), false);
  }

  protected async unlock(password: string): Promise<void> {
    const book = this.ctrl.book();
    if (!book) return;
    this.unlocking.set(true);
    try {
      await this.session.open(book, password);
      this.afterOpen(null);
    } finally {
      this.unlocking.set(false);
    }
  }

  /** Mouse over a toolbar keeps it up; touch has no hover, so it only restarts the timer. */
  protected chromePointer(e: PointerEvent, entering: boolean): void {
    if (e.pointerType !== 'mouse') return;
    if (entering) this.chrome.hold();
    else this.chrome.poke();
  }

  /** Keyboard focus in a toolbar keeps it up; focus from a tap does not pin it. */
  protected chromeFocus(e: FocusEvent): void {
    const fromPointer = performance.now() - this.lastPointerDown < 800;
    if (!fromPointer && e.target instanceof Element && e.target.matches(':focus-visible')) this.chrome.hold();
    else this.chrome.poke();
  }

  /** Touch has no hover: a touch near the top or bottom edge brings hidden toolbars back. */
  protected onPointerDown(e: PointerEvent): void {
    this.lastPointerDown = performance.now();
    if (!this.chrome.focusMode() || e.pointerType === 'mouse' || this.chrome.chromeVisible()) return;
    if (e.clientY < 56 || e.clientY > window.innerHeight - 56) {
      this.chrome.poke();
      // This touch only reveals the toolbars: don't let it also press whatever just slid under it.
      e.preventDefault();
      const swallow = (c: MouseEvent): void => {
        c.preventDefault();
        c.stopPropagation();
      };
      document.addEventListener('click', swallow, { capture: true, once: true });
      setTimeout(() => document.removeEventListener('click', swallow, { capture: true }), 600);
    }
  }

  protected onPointerMove(e: PointerEvent): void {
    if (!this.chrome.focusMode() || e.pointerType !== 'mouse') return;
    if (e.clientY < 72 || e.clientY > window.innerHeight - 64) this.chrome.poke();
  }

  private registerCommands(): void {
    const ready = (): boolean => this.session.status() === 'ready';
    const paged = (): boolean => ready() && this.ctrl.mode() !== 'scroll';
    const cmd = (c: Omit<Command, 'group'> & { group?: Command['group'] }): Command => ({ group: 'Reader', when: ready, ...c });
    const commands: Command[] = [
      cmd({ id: 'reader.next', title: 'Next page', icon: 'chevron-right', keys: ['arrowright', 'pagedown', 'space', 'j'], when: paged, run: () => this.ctrl.next() }),
      cmd({ id: 'reader.prev', title: 'Previous page', icon: 'chevron-left', keys: ['arrowleft', 'pageup', 'shift+space', 'k'], when: paged, run: () => this.ctrl.prev() }),
      cmd({ id: 'reader.next-down', title: 'Next page', keys: ['arrowdown'], paletteHidden: true, when: () => paged() && this.ctrl.zoom().mode !== 'custom', run: () => this.ctrl.next() }),
      cmd({ id: 'reader.prev-up', title: 'Previous page', keys: ['arrowup'], paletteHidden: true, when: () => paged() && this.ctrl.zoom().mode !== 'custom', run: () => this.ctrl.prev() }),
      cmd({ id: 'reader.next-scroll', title: 'Next page', keys: ['arrowright', 'j'], paletteHidden: true, when: () => ready() && this.ctrl.mode() === 'scroll', run: () => this.ctrl.next() }),
      cmd({ id: 'reader.prev-scroll', title: 'Previous page', keys: ['arrowleft', 'k'], paletteHidden: true, when: () => ready() && this.ctrl.mode() === 'scroll', run: () => this.ctrl.prev() }),
      cmd({ id: 'reader.first', title: 'First page', icon: 'chevrons-left', keys: ['home'], run: () => this.ctrl.first() }),
      cmd({ id: 'reader.last', title: 'Last page', icon: 'chevrons-right', keys: ['end'], run: () => this.ctrl.last() }),
      cmd({ id: 'reader.goto', title: 'Go to page…', icon: 'corner-down-left', keys: ['mod+g'], run: () => this.goToPrompt() }),
      cmd({ id: 'reader.search', title: 'Search in book', icon: 'search', keys: ['mod+f', '/'], allowInInputs: true, run: () => this.chrome.openSearch() }),
      cmd({ id: 'reader.sidebar', title: 'Toggle reader sidebar', icon: 'panel-left', keys: ['mod+b'], run: () => this.chrome.toggleSidebar() }),
      cmd({ id: 'reader.contents', title: 'Show contents', icon: 'list-tree', keys: ['shift+c'], run: () => this.chrome.openTab('outline') }),
      cmd({ id: 'reader.thumbnails', title: 'Show page thumbnails', icon: 'layout-grid', run: () => this.chrome.openTab('thumbnails') }),
      cmd({ id: 'reader.bookmarks', title: 'Show bookmarks', icon: 'bookmark', run: () => this.chrome.openTab('bookmarks') }),
      cmd({ id: 'reader.bookmark', title: 'Bookmark this page', icon: 'bookmark-plus', keys: ['b'], run: () => this.ctrl.toggleBookmark() }),
      cmd({ id: 'reader.zoom-in', title: 'Zoom in', icon: 'zoom-in', keys: ['mod+=', 'mod++'], run: () => this.ctrl.zoomStep(1) }),
      cmd({ id: 'reader.zoom-out', title: 'Zoom out', icon: 'zoom-out', keys: ['mod+-'], run: () => this.ctrl.zoomStep(-1) }),
      cmd({ id: 'reader.fit-page', title: 'Fit whole page', icon: 'maximize', keys: ['mod+0'], run: () => this.ctrl.setZoom('fit-page') }),
      cmd({ id: 'reader.fit-width', title: 'Fit page width', icon: 'columns', keys: ['shift+w'], run: () => this.ctrl.setZoom('fit-width') }),
      cmd({ id: 'reader.mode', title: 'Cycle reading mode (book, scroll, fast)', icon: 'book-open', keys: ['m'], run: () => this.cycleMode() }),
      cmd({ id: 'reader.mode-book', title: 'Reading mode: book with page curl', icon: 'book-open', run: () => this.ctrl.setMode('book') }),
      cmd({ id: 'reader.mode-scroll', title: 'Reading mode: continuous scroll', icon: 'rows', run: () => this.ctrl.setMode('scroll') }),
      cmd({ id: 'reader.mode-single', title: 'Reading mode: single page, no animation', icon: 'file-single', run: () => this.ctrl.setMode('single') }),
      cmd({
        id: 'reader.spread',
        title: 'Toggle two-page spread',
        icon: 'columns',
        keys: ['d'],
        when: () => ready() && this.ctrl.mode() === 'book',
        run: () => this.ctrl.setLayout(this.ctrl.spread() ? 'single' : 'spread'),
      }),
      cmd({ id: 'reader.page-theme', title: 'Cycle page colour (paper, sepia, night)', icon: 'palette', keys: ['p'], run: () => this.cyclePageTheme() }),
      cmd({ id: 'reader.focus', title: 'Toggle focus mode', icon: 'focus', keys: ['f'], run: () => this.chrome.toggleFocusMode() }),
      cmd({
        id: 'reader.focus-exit',
        title: 'Leave focus mode',
        keys: ['escape'],
        paletteHidden: true,
        when: () => this.chrome.focusMode(),
        run: () => this.chrome.setFocusMode(false),
      }),
      ...this.annotationCommands(ready),
      cmd({ id: 'reader.fullscreen', title: 'Toggle full screen', icon: 'maximize', keys: ['shift+f'], run: () => void this.chrome.toggleFullscreen() }),
    ];
    this.commands.register(commands, this.destroyRef);
  }

  private annotationCommands(ready: () => boolean): Command[] {
    const bookId = (): string => this.ctrl.bookId();
    const tool = (id: AnnotationToolId, title: string, keys: string[]): Command => ({
      id: 'annotate.tool-' + id,
      title: 'Tool: ' + title,
      group: 'Annotate',
      icon: 'pen',
      keys,
      when: ready,
      run: () => {
        this.store.annotations.setTool(id);
        if (id !== 'select') this.chrome.toolsOpen.set(true);
      },
    });
    const hasSelection = (): boolean => ready() && !!this.annotations.selection();
    return [
      { id: 'annotate.tools', title: 'Show annotation tools', group: 'Annotate', icon: 'pen', keys: ['a'], when: ready, run: () => this.chrome.toggleTools() },
      tool('select', 'select', ['v']),
      tool('highlight', 'highlight text', ['h']),
      tool('underline', 'underline text', ['u']),
      tool('strikeout', 'strike through text', []),
      tool('squiggly', 'squiggly underline', []),
      tool('pen', 'pen', ['i']),
      tool('highlighter', 'marker', ['shift+h']),
      tool('eraser', 'eraser', ['e']),
      tool('lasso', 'lasso', ['l']),
      tool('shape', 'shapes', ['r']),
      tool('textbox', 'text box', ['t']),
      tool('sticky', 'sticky note', ['n']),
      tool('stamp', 'stamp', ['s']),
      tool('area', 'area highlight', ['shift+a']),
      { id: 'annotate.undo', title: 'Undo annotation change', group: 'Annotate', icon: 'undo', keys: ['mod+z'], when: ready, run: () => this.annotations.undo(bookId()) },
      { id: 'annotate.redo', title: 'Redo annotation change', group: 'Annotate', icon: 'redo', keys: ['mod+shift+z', 'mod+y'], when: ready, run: () => this.annotations.redo(bookId()) },
      {
        id: 'annotate.delete',
        title: 'Delete selected annotations',
        group: 'Annotate',
        icon: 'trash',
        keys: ['delete', 'backspace'],
        when: hasSelection,
        run: () => this.annotations.remove(this.annotations.selected().map((a) => a.id)),
      },
      {
        id: 'annotate.escape',
        title: 'Deselect / back to select tool',
        group: 'Annotate',
        keys: ['escape'],
        paletteHidden: true,
        when: () => ready() && (!!this.annotations.selection() || this.store.annotations.tool().active !== 'select'),
        run: () => {
          if (this.annotations.selection()) this.annotations.clearSelection();
          else this.store.annotations.setTool('select');
        },
      },
      { id: 'annotate.export', title: 'Export or print annotations…', group: 'Annotate', icon: 'download', keys: ['mod+shift+e', 'mod+p'], when: ready, run: () => this.exporter.open() },
      { id: 'notes.toggle', title: 'Toggle notes panel', group: 'Notes', icon: 'notebook', keys: ['shift+n'], when: ready, run: () => this.store.ui.togglePanel('notesPanel') },
      { id: 'notes.new', title: 'New note for this book', group: 'Notes', icon: 'plus', when: ready, run: () => { this.store.ui.setPanelOpen('notesPanel', true); this.notes.create(bookId()); } },
      { id: 'study.ai', title: 'Ask Claude (AI study help)', group: 'Study', icon: 'sparkles', keys: ['shift+i'], when: () => ready() && this.ai.settings().enabled, run: () => (this.ai.open() ? this.ai.close() : this.ai.open.set(true)) },
      { id: 'study.ai-summary', title: 'AI: summarize this chapter', group: 'Study', icon: 'sparkles', when: () => ready() && this.ai.settings().enabled, run: () => void this.ai.start('summary-chapter') },
      { id: 'study.ai-quiz', title: 'AI: quiz me on this chapter', group: 'Study', icon: 'sparkles', when: () => ready() && this.ai.settings().enabled, run: () => void this.ai.start('quiz') },
      { id: 'study.ai-cards', title: 'AI: make flashcards from this chapter', group: 'Study', icon: 'cards', when: () => ready() && this.ai.settings().enabled, run: () => void this.ai.start('flashcards') },
      { id: 'study.new-card', title: 'New flashcard for this book', group: 'Study', icon: 'cards', when: ready, run: () => this.cards.newCard(bookId()) },
      { id: 'annotate.panel', title: 'Show annotations list', group: 'Annotate', icon: 'highlighter', run: () => this.chrome.openTab('annotations'), when: ready },
    ];
  }

  private cycleMode(): void {
    const i = MODES.indexOf(this.ctrl.mode());
    this.ctrl.setMode(MODES[(i + 1) % MODES.length] ?? 'book');
  }

  private cyclePageTheme(): void {
    const current = this.store.settings.reading().pageTheme;
    const i = PAGE_THEMES.indexOf(current);
    this.store.settings.updateReading({ pageTheme: PAGE_THEMES[(i + 1) % PAGE_THEMES.length] ?? 'normal' });
  }

  private goToPrompt(): void {
    if (this.chrome.focusMode()) this.chrome.poke();
    const header = document.querySelector<HTMLButtonElement>('fo-reader-toolbar fo-popover button[title="Go to page"]');
    header?.click();
  }
}
