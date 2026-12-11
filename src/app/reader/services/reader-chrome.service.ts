import { DOCUMENT, Injectable, type OnDestroy, computed, inject, signal } from '@angular/core';
import type { ReaderSidebarTab } from '../../core/models';
import { AppStore } from '../../core/store/app-store';
import { LayoutService } from '../../layout/layout.service';

const AUTO_HIDE_MS = 2600;

/**
 * The reader's surrounding UI: sidebars, focus mode (auto-hiding chrome),
 * fullscreen. Panel states persist through the ui slice.
 */
@Injectable()
export class ReaderChrome implements OnDestroy {
  private readonly ui = inject(AppStore).ui;
  private readonly doc = inject(DOCUMENT);
  readonly layout = inject(LayoutService);

  readonly focusMode = this.ui.focusMode;
  readonly fullscreen = signal(!!this.doc.fullscreenElement);
  readonly sidebar = computed(() => this.ui.panels().readerSidebar);
  readonly notes = computed(() => this.ui.panels().notesPanel);
  /** In focus mode the toolbars hide until the pointer comes near them. */
  readonly chromeVisible = signal(true);
  /** Hooks the page registers so the toolbar can reach child components. */
  /** Set when the search field should take focus as soon as it is on screen. */
  readonly searchFocusPending = signal(false);

  private hideTimer: ReturnType<typeof setTimeout> | null = null;
  private shownAt = 0;
  private readonly onFullscreen = (): void => this.fullscreen.set(!!this.doc.fullscreenElement);

  constructor() {
    this.doc.addEventListener('fullscreenchange', this.onFullscreen);
  }

  ngOnDestroy(): void {
    this.doc.removeEventListener('fullscreenchange', this.onFullscreen);
    if (this.hideTimer) clearTimeout(this.hideTimer);
  }

  toggleSidebar(): void {
    this.ui.togglePanel('readerSidebar');
  }

  openTab(tab: ReaderSidebarTab): void {
    this.ui.setReaderSidebarTab(tab);
  }

  closeSidebar(): void {
    this.ui.setPanelOpen('readerSidebar', false);
  }

  openSearch(): void {
    this.ui.setReaderSidebarTab('search');
    if (this.focusMode()) this.setFocusMode(false);
    this.searchFocusPending.set(true);
  }

  /** The annotation tool rail. */
  readonly toolsOpen = signal(false);

  toggleTools(): void {
    this.toolsOpen.update((v) => !v);
  }

  toggleNotes(): void {
    this.ui.togglePanel('notesPanel');
  }

  setFocusMode(on: boolean): void {
    this.ui.setFocusMode(on);
    if (on) {
      this.ui.setPanelOpen('readerSidebar', false);
      this.poke();
    } else {
      this.chromeVisible.set(true);
    }
  }

  toggleFocusMode(): void {
    this.setFocusMode(!this.focusMode());
  }

  async toggleFullscreen(): Promise<void> {
    try {
      if (this.doc.fullscreenElement) await this.doc.exitFullscreen();
      else await this.doc.documentElement.requestFullscreen({ navigationUI: 'hide' });
    } catch {
      /* not allowed (e.g. iOS Safari): focus mode still works */
    }
  }

  /** Show the chrome briefly (pointer moved near it, a key was pressed…). */
  poke(): void {
    if (!this.focusMode()) return;
    if (!this.chromeVisible()) this.shownAt = performance.now();
    this.chromeVisible.set(true);
    if (this.hideTimer) clearTimeout(this.hideTimer);
    this.hideTimer = setTimeout(() => {
      // Not while one of the toolbars' menus or popovers is open: wait until it closes.
      if (this.doc.querySelector('.reader-chrome :popover-open, .reader-chrome [aria-expanded="true"]')) this.poke();
      else this.chromeVisible.set(false);
    }, AUTO_HIDE_MS);
  }

  /**
   * Touch: a tap beside the page hides the toolbars (entering focus mode, where they float over
   * the page) or brings them back for a few seconds, like moving the mouse to an edge.
   */
  tapToggle(): void {
    if (!this.focusMode()) {
      this.setFocusMode(true);
      this.hideNow();
    } else if (this.chromeVisible()) {
      // The same touch may already have brought them back (an edge touch): keep them up.
      if (performance.now() - this.shownAt < 500) return;
      this.hideNow();
    } else {
      this.poke();
    }
  }

  private hideNow(): void {
    if (this.hideTimer) clearTimeout(this.hideTimer);
    this.hideTimer = null;
    this.chromeVisible.set(false);
  }

  /** Keep the chrome up while the pointer or focus is inside it. */
  hold(): void {
    if (this.hideTimer) clearTimeout(this.hideTimer);
    this.chromeVisible.set(true);
  }
}
