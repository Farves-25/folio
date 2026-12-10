import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { NavigationEnd, Router, RouterLink } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { filter, map } from 'rxjs';
import { CommandService } from '../core/commands/command.service';
import type { Collection, LibraryShelf } from '../core/models';
import { ThemeService } from '../core/theme/theme.service';
import { AppStore } from '../core/store/app-store';
import { shelfEquals, shelfToParam } from '../core/store/slices/library.selectors';
import { StorageMeterComponent } from '../library/components/storage-meter.component';
import { DialogService } from '../shared/services/dialog.service';
import { IconComponent, type IconName } from '../shared/ui/icon.component';
import { type MenuEntry, MenuComponent } from '../shared/ui/menu.component';
import { LayoutService } from './layout.service';
import { PomodoroWidgetComponent } from '../study/components/pomodoro-widget.component';
import { FlashcardService } from '../study/flashcards.service';

interface ShelfLink {
  readonly shelf: LibraryShelf;
  readonly label: string;
  readonly icon: IconName;
  readonly count: number;
}

const THEME_ICON: Record<string, IconName> = { system: 'monitor', light: 'sun', dark: 'moon', sepia: 'scroll' };
const THEME_LABEL: Record<string, string> = { system: 'System theme', light: 'Light theme', dark: 'Dark theme', sepia: 'Sepia theme' };

@Component({
  selector: 'fo-app-sidebar',
  imports: [RouterLink, IconComponent, MenuComponent, StorageMeterComponent, PomodoroWidgetComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex h-full min-h-0 flex-col' },
  template: `
    <div class="flex h-16 shrink-0 items-center justify-between pr-2 pl-5">
      <a routerLink="/library" class="font-serif text-[26px] leading-none font-medium tracking-tight text-ink" (click)="closeDrawer()">Folio</a>
      <button type="button" class="icon-btn" [attr.aria-label]="layout.isDesktop() ? 'Hide sidebar' : 'Close navigation'" (click)="hide()">
        <fo-icon [name]="layout.isDesktop() ? 'panel-left' : 'x'" />
      </button>
    </div>

    <nav class="flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto px-3 pb-4" aria-label="Library">
      <ul class="flex flex-col gap-0.5" role="list">
        @for (link of shelves(); track link.label) {
          <li>
            <a
              [routerLink]="'/library'"
              [queryParams]="{ shelf: param(link.shelf) }"
              class="nav-item"
              [attr.aria-current]="isActive(link.shelf) ? 'page' : null"
              (click)="closeDrawer()"
            >
              <fo-icon [name]="link.icon" [size]="17" />
              <span class="flex-1 truncate">{{ link.label }}</span>
              <span class="text-xs text-ink-faint tabular-nums">{{ link.count }}</span>
            </a>
          </li>
        }
      </ul>

      <section aria-labelledby="study-heading">
        <h2 id="study-heading" class="eyebrow mb-1 pl-3">Study</h2>
        <ul class="flex flex-col gap-0.5" role="list">
          @for (l of studyLinks; track l.path) {
            <li>
              <a [routerLink]="l.path" class="nav-item" [attr.aria-current]="url().startsWith(l.path) ? 'page' : null" (click)="closeDrawer()">
                <fo-icon [name]="l.icon" [size]="17" />
                <span class="flex-1 truncate">{{ l.label }}</span>
                @if (l.path === '/flashcards' && cards.dueCount()) {
                  <span class="rounded-full bg-accent px-1.5 text-[11px] font-medium text-accent-ink tabular-nums" [attr.aria-label]="cards.dueCount() + ' due'">{{ cards.dueCount() }}</span>
                }
              </a>
            </li>
          }
        </ul>
      </section>

      <section aria-labelledby="collections-heading">
        <div class="mb-1 flex items-center justify-between pr-1 pl-3">
          <h2 id="collections-heading" class="eyebrow">Collections</h2>
          <button type="button" class="icon-btn h-7 w-7" aria-label="New collection" (click)="newCollection()">
            <fo-icon name="plus" [size]="15" />
          </button>
        </div>
        <ul class="flex flex-col gap-0.5" role="list">
          @for (c of lib.collections(); track c.id) {
            <li
              class="group/col relative rounded-lg transition-shadow"
              [class.ring-2]="dropTarget() === c.id"
              [class.ring-accent]="dropTarget() === c.id"
              (dragover)="onDragOver($event, c.id)"
              (dragleave)="dropTarget.set(null)"
              (drop)="onDrop($event, c)"
            >
              <a
                [routerLink]="'/library'"
                [queryParams]="{ shelf: param({ kind: 'collection', id: c.id }) }"
                class="nav-item pr-9"
                [attr.aria-current]="isActive({ kind: 'collection', id: c.id }) ? 'page' : null"
                (click)="closeDrawer()"
              >
                <fo-icon name="folder" [size]="17" />
                <span class="flex-1 truncate">{{ c.name }}</span>
                <span class="text-xs text-ink-faint tabular-nums group-hover/col:opacity-0">{{ counts().collections[c.id] ?? 0 }}</span>
              </a>
              <fo-menu
                class="absolute top-1/2 right-1 -translate-y-1/2 opacity-0 group-hover/col:opacity-100 focus-within:opacity-100"
                [label]="'Collection actions for ' + c.name"
                [entries]="collectionMenu(c)"
                triggerClass="icon-btn h-7 w-7"
                [iconSize]="15"
              />
            </li>
          } @empty {
            <li class="px-3 py-1.5 text-xs leading-relaxed text-ink-faint">Group books into collections. Drag a book here to file it.</li>
          }
        </ul>
      </section>

      @if (lib.tags().length) {
        <section aria-labelledby="tags-heading">
          <h2 id="tags-heading" class="eyebrow mb-2 pl-3">Tags</h2>
          <div class="flex flex-wrap gap-1.5 px-2">
            @for (t of topTags(); track t.tag) {
              <button type="button" class="chip" [attr.aria-pressed]="lib.view().tags.includes(t.tag)" (click)="toggleTag(t.tag)">
                #{{ t.tag }} <span class="text-ink-faint">{{ t.count }}</span>
              </button>
            }
          </div>
        </section>
      }
    </nav>

    <div class="shrink-0 border-t border-line px-3 pt-2 pb-3">
      <fo-storage-meter />
      <div class="mt-1 flex items-center gap-1">
        <a routerLink="/settings" class="nav-item min-w-0 flex-1" [attr.aria-current]="onSettings() ? 'page' : null" (click)="closeDrawer()">
          <fo-icon name="settings" [size]="17" />
          <span class="truncate">Settings</span>
        </a>
        <fo-pomodoro-widget class="shrink-0" />
        <button type="button" class="icon-btn shrink-0" [attr.aria-label]="themeLabel() + ' (change theme)'" [title]="themeLabel()" (click)="theme.cycle()">
          <fo-icon [name]="themeIcon()" [size]="17" />
        </button>
        <button type="button" class="icon-btn shrink-0" aria-label="Keyboard shortcuts" title="Keyboard shortcuts (?)" (click)="commands.shortcutsOpen.set(true)">
          <fo-icon name="keyboard" [size]="17" />
        </button>
      </div>
    </div>
  `,
  styles: `
    .nav-item {
      display: flex;
      height: 2.25rem;
      align-items: center;
      gap: 0.75rem;
      border-radius: 0.5rem;
      padding: 0 0.75rem;
      font-size: 0.875rem;
      color: var(--ink-muted);
      transition: background-color 150ms, color 150ms;
    }
    .nav-item:hover {
      background: var(--surface);
      color: var(--ink);
    }
    .nav-item[aria-current='page'] {
      background: var(--surface-raised);
      color: var(--ink);
      font-weight: 500;
      box-shadow: var(--shadow-sm);
    }
  `,
})
export class AppSidebarComponent {
  private readonly store = inject(AppStore);
  protected readonly lib = this.store.library;
  protected readonly layout = inject(LayoutService);
  protected readonly theme = inject(ThemeService);
  protected readonly commands = inject(CommandService);
  private readonly dialogs = inject(DialogService);
  private readonly router = inject(Router);

  protected readonly dropTarget = signal<string | null>(null);
  protected readonly counts = this.lib.shelfCounts;
  protected readonly topTags = computed(() => this.lib.tags().slice(0, 16));

  protected readonly url = toSignal(
    this.router.events.pipe(
      filter((e): e is NavigationEnd => e instanceof NavigationEnd),
      map((e) => e.urlAfterRedirects),
    ),
    { initialValue: this.router.url },
  );
  private readonly onLibrary = computed(() => this.url().startsWith('/library'));
  protected readonly onSettings = computed(() => this.url().startsWith('/settings'));
  protected readonly cards = inject(FlashcardService);
  protected readonly studyLinks: readonly { path: string; label: string; icon: IconName }[] = [
    { path: '/notes', label: 'Notes', icon: 'notebook' },
    { path: '/highlights', label: 'Highlights', icon: 'highlighter' },
    { path: '/flashcards', label: 'Flashcards', icon: 'cards' },
    { path: '/vocabulary', label: 'Vocabulary', icon: 'dictionary' },
    { path: '/stats', label: 'Reading stats', icon: 'bar-chart' },
  ];

  protected readonly shelves = computed<ShelfLink[]>(() => {
    const c = this.counts();
    return [
      { shelf: { kind: 'all' }, label: 'All books', icon: 'library', count: c.all },
      { shelf: { kind: 'recent' }, label: 'Recently opened', icon: 'clock', count: c.recent },
      { shelf: { kind: 'favorites' }, label: 'Favorites', icon: 'star', count: c.favorites },
      { shelf: { kind: 'finished' }, label: 'Finished', icon: 'check', count: c.finished },
    ];
  });

  protected readonly themeIcon = computed(() => THEME_ICON[this.theme.mode()] ?? 'monitor');
  protected readonly themeLabel = computed(() => THEME_LABEL[this.theme.mode()] ?? 'Theme');

  protected param(shelf: LibraryShelf): string {
    return shelfToParam(shelf);
  }

  protected isActive(shelf: LibraryShelf): boolean {
    return this.onLibrary() && shelfEquals(shelf, this.lib.view().shelf);
  }

  protected closeDrawer(): void {
    this.layout.mobileNavOpen.set(false);
  }

  protected hide(): void {
    if (this.layout.isDesktop()) this.store.ui.setPanelOpen('appSidebar', false);
    else this.closeDrawer();
  }

  protected toggleTag(tag: string): void {
    this.lib.toggleTagFilter(tag);
    if (!this.onLibrary()) void this.router.navigate(['/library']);
    this.closeDrawer();
  }

  protected async newCollection(): Promise<void> {
    const name = await this.dialogs.prompt({ title: 'New collection', label: 'Name', placeholder: 'e.g. Philosophy', confirmLabel: 'Create' });
    if (!name) return;
    const id = this.lib.createCollection(name);
    void this.router.navigate(['/library'], { queryParams: { shelf: shelfToParam({ kind: 'collection', id }) } });
  }

  protected collectionMenu(c: Collection): () => MenuEntry[] {
    return () => {
      const list = this.lib.collections();
      const index = list.findIndex((x) => x.id === c.id);
      return [
        { label: 'Rename…', icon: 'pencil', run: () => void this.rename(c) },
        { label: 'Move up', icon: 'arrow-up', disabled: index <= 0, run: () => this.lib.moveCollection(c.id, index - 1) },
        { label: 'Move down', icon: 'arrow-down', disabled: index >= list.length - 1, run: () => this.lib.moveCollection(c.id, index + 1) },
        { kind: 'separator' },
        { label: 'Delete collection', icon: 'trash', danger: true, run: () => void this.remove(c) },
      ];
    };
  }

  private async rename(c: Collection): Promise<void> {
    const name = await this.dialogs.prompt({ title: 'Rename collection', label: 'Name', value: c.name, confirmLabel: 'Rename' });
    if (name) this.lib.renameCollection(c.id, name);
  }

  private async remove(c: Collection): Promise<void> {
    const ok = await this.dialogs.confirm({
      title: `Delete “${c.name}”?`,
      message: 'The books stay in your library; only the collection is removed.',
      confirmLabel: 'Delete collection',
      danger: true,
    });
    if (ok) this.lib.deleteCollection(c.id);
  }

  protected onDragOver(event: DragEvent, id: string): void {
    if (!event.dataTransfer?.types.includes('application/x-folio-book')) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'link';
    this.dropTarget.set(id);
  }

  protected onDrop(event: DragEvent, c: Collection): void {
    const bookId = event.dataTransfer?.getData('application/x-folio-book');
    this.dropTarget.set(null);
    if (!bookId) return;
    event.preventDefault();
    event.stopPropagation();
    this.lib.setInCollection([bookId], c.id, true);
  }
}
