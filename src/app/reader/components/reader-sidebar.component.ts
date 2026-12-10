import { ReaderChrome } from '../services/reader-chrome.service';
import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { AnnotationsPanelComponent } from '../../annotations/components/annotations-panel.component';
import type { ReaderSidebarTab } from '../../core/models';
import { AppStore } from '../../core/store/app-store';
import { IconComponent, type IconName } from '../../shared/ui/icon.component';
import { BookmarksPanelComponent } from './bookmarks-panel.component';
import { OutlinePanelComponent } from './outline-panel.component';
import { SearchPanelComponent } from './search-panel.component';
import { ThumbnailsPanelComponent } from './thumbnails-panel.component';

const TABS: readonly { id: ReaderSidebarTab; label: string; icon: IconName }[] = [
  { id: 'thumbnails', label: 'Pages', icon: 'layout-grid' },
  { id: 'outline', label: 'Contents', icon: 'list-tree' },
  { id: 'bookmarks', label: 'Bookmarks', icon: 'bookmark' },
  { id: 'annotations', label: 'Annotations', icon: 'highlighter' },
  { id: 'search', label: 'Search', icon: 'search' },
];

@Component({
  selector: 'fo-reader-sidebar',
  imports: [IconComponent, ThumbnailsPanelComponent, OutlinePanelComponent, BookmarksPanelComponent, SearchPanelComponent, AnnotationsPanelComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex h-full min-h-0 flex-col' },
  template: `
    <div class="flex shrink-0 items-center gap-1 border-b border-line px-2 py-1.5">
    <div class="flex min-w-0 flex-1 items-center gap-0.5" role="tablist" aria-label="Sidebar" (keydown)="onTabKey($event)">
      @for (t of tabs; track t.id) {
        <button
          type="button"
          role="tab"
          class="icon-btn h-9 flex-1"
          [id]="'rtab-' + t.id"
          [attr.aria-selected]="tab() === t.id"
          [attr.aria-controls]="'rpanel-' + t.id"
          [attr.tabindex]="tab() === t.id ? 0 : -1"
          [attr.aria-label]="t.label"
          [title]="t.label"
          (click)="select(t.id)"
        >
          <fo-icon [name]="t.icon" [size]="17" />
        </button>
      }
    </div>
    <span class="h-5 w-px shrink-0 bg-line" aria-hidden="true"></span>
    <button type="button" class="icon-btn h-9 w-9 shrink-0" aria-label="Close sidebar" title="Close sidebar (Ctrl+B)" (click)="chrome.closeSidebar()">
      <fo-icon name="x" [size]="17" />
    </button>
    </div>
    <div class="shrink-0 px-4 pt-3 pb-1">
      <h2 class="eyebrow">{{ title() }}</h2>
    </div>
    <div class="min-h-0 flex-1" role="tabpanel" [id]="'rpanel-' + tab()" [attr.aria-labelledby]="'rtab-' + tab()">
      @switch (tab()) {
        @case ('thumbnails') {
          <fo-thumbnails-panel />
        }
        @case ('outline') {
          <fo-outline-panel />
        }
        @case ('bookmarks') {
          <fo-bookmarks-panel />
        }
        @case ('annotations') {
          <fo-annotations-panel />
        }
        @case ('search') {
          <fo-search-panel />
        }
      }
    </div>
  `,
})
export class ReaderSidebarComponent {
  private readonly ui = inject(AppStore).ui;
  protected readonly chrome = inject(ReaderChrome);
  protected readonly tabs = TABS;
  protected readonly tab = computed(() => this.ui.panels().readerSidebar.tab);
  protected readonly title = computed(() => TABS.find((t) => t.id === this.tab())?.label ?? '');

  protected select(id: ReaderSidebarTab): void {
    this.ui.setReaderSidebarTab(id);
  }

  /** Focus the search box (used by Ctrl+F). */
  protected onTabKey(e: KeyboardEvent): void {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    e.preventDefault();
    e.stopPropagation();
    const i = TABS.findIndex((t) => t.id === this.tab());
    const next = TABS[(i + (e.key === 'ArrowRight' ? 1 : -1) + TABS.length) % TABS.length];
    if (!next) return;
    this.select(next.id);
    queueMicrotask(() => document.getElementById(`rtab-${next.id}`)?.focus());
  }
}
