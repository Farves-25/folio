import { ChangeDetectionStrategy, Component, ElementRef, Injector, afterNextRender, inject, input, signal, viewChild, computed } from '@angular/core';
import { IconComponent, type IconName } from './icon.component';

export type MenuEntry =
  | {
      readonly kind?: 'item';
      readonly label: string;
      readonly icon?: IconName;
      readonly run: () => void;
      readonly danger?: boolean;
      /** Renders as a checkbox item. */
      readonly checked?: boolean;
      readonly disabled?: boolean;
      readonly hint?: string;
    }
  | { readonly kind: 'separator' }
  | { readonly kind: 'heading'; readonly label: string };

let nextId = 0;

/**
 * Accessible dropdown menu in the top layer (Popover API): light-dismiss,
 * Esc, arrow-key navigation, focus returns to the trigger.
 * `entries` is a function so long lists of cards don't build menus up front.
 */
@Component({
  selector: 'fo-menu',
  imports: [IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'inline-flex' },
  template: `
    <button
      #trigger
      type="button"
      [class]="triggerClass()"
      [attr.aria-label]="triggerName()"
      [attr.title]="label()"
      aria-haspopup="menu"
      [attr.aria-expanded]="open()"
      [attr.aria-controls]="menuId"
      (click)="toggle($event)"
    >
      <fo-icon [name]="icon()" [size]="iconSize()" />
      @if (text()) {
        <span>{{ text() }}</span>
      }
    </button>
    <div
      #panel
      popover="auto"
      [id]="menuId"
      role="menu"
      [attr.aria-label]="label()"
      class="menu-panel"
      (toggle)="onToggle($event)"
      (keydown)="onKeydown($event)"
    >
      @for (entry of items(); track $index) {
        @switch (entry.kind) {
          @case ('separator') {
            <div role="separator" class="my-1 h-px bg-line"></div>
          }
          @case ('heading') {
            <div class="px-3 pb-1 pt-2 text-[11px] font-semibold uppercase tracking-wider text-ink-faint">{{ entry.label }}</div>
          }
          @default {
            <button
              type="button"
              [attr.role]="entry.checked === undefined ? 'menuitem' : 'menuitemcheckbox'"
              [attr.aria-checked]="entry.checked === undefined ? null : entry.checked"
              class="menu-item"
              [class.text-danger]="entry.danger"
              [disabled]="entry.disabled"
              tabindex="-1"
              (click)="choose(entry.run)"
            >
              @if (entry.checked !== undefined) {
                <span class="flex h-4 w-4 items-center justify-center">
                  @if (entry.checked) {
                    <fo-icon name="check" [size]="15" />
                  }
                </span>
              } @else if (entry.icon) {
                <fo-icon [name]="entry.icon" [size]="16" class="opacity-80" />
              }
              <span class="flex-1 truncate text-left">{{ entry.label }}</span>
              @if (entry.hint) {
                <span class="text-xs text-ink-faint">{{ entry.hint }}</span>
              }
            </button>
          }
        }
      }
    </div>
  `,
})
export class MenuComponent {
  readonly entries = input.required<() => readonly MenuEntry[]>();
  readonly label = input.required<string>();
  readonly icon = input<IconName>('more');
  readonly iconSize = input(18);
  readonly text = input('');
  /** Visible text comes first in the accessible name (WCAG 2.5.3, label in name). */
  protected readonly triggerName = computed(() => (this.text() ? `${this.text()}, ${this.label()}` : this.label()));
  readonly triggerClass = input('icon-btn');
  readonly align = input<'start' | 'end'>('end');

  private readonly injector = inject(Injector);
  protected readonly menuId = `fo-menu-${++nextId}`;
  protected readonly open = signal(false);
  protected readonly items = signal<readonly MenuEntry[]>([]);
  private readonly trigger = viewChild.required<ElementRef<HTMLButtonElement>>('trigger');
  private readonly panel = viewChild.required<ElementRef<HTMLElement>>('panel');

  protected toggle(event: MouseEvent): void {
    event.preventDefault();
    event.stopPropagation();
    const panel = this.panel().nativeElement;
    if (this.open()) {
      panel.hidePopover();
      return;
    }
    this.items.set(this.entries()());
    // Measure and place only once the new items are in the DOM.
    afterNextRender(
      {
        write: () => {
          panel.showPopover();
          this.position();
          this.focusItem(0);
        },
      },
      { injector: this.injector },
    );
  }

  protected onToggle(event: Event): void {
    const open = (event as ToggleEvent).newState === 'open';
    this.open.set(open);
  }

  protected choose(run: () => void): void {
    this.panel().nativeElement.hidePopover();
    this.trigger().nativeElement.focus();
    run();
  }

  protected onKeydown(event: KeyboardEvent): void {
    const items = this.focusables();
    const index = items.indexOf(document.activeElement as HTMLButtonElement);
    switch (event.key) {
      case 'ArrowDown':
        event.preventDefault();
        this.focusItem((index + 1) % items.length);
        break;
      case 'ArrowUp':
        event.preventDefault();
        this.focusItem((index - 1 + items.length) % items.length);
        break;
      case 'Home':
        event.preventDefault();
        this.focusItem(0);
        break;
      case 'End':
        event.preventDefault();
        this.focusItem(items.length - 1);
        break;
      case 'Escape':
      case 'Tab':
        event.preventDefault();
        this.panel().nativeElement.hidePopover();
        this.trigger().nativeElement.focus();
        break;
    }
  }

  private focusables(): HTMLButtonElement[] {
    return [...this.panel().nativeElement.querySelectorAll<HTMLButtonElement>('button:not([disabled])')];
  }

  private focusItem(i: number): void {
    this.focusables()[i]?.focus();
  }

  private position(): void {
    const t = this.trigger().nativeElement.getBoundingClientRect();
    const panel = this.panel().nativeElement;
    const p = panel.getBoundingClientRect();
    const margin = 8;
    let left = this.align() === 'end' ? t.right - p.width : t.left;
    left = Math.min(Math.max(margin, left), window.innerWidth - p.width - margin);
    let top = t.bottom + 6;
    if (top + p.height > window.innerHeight - margin) top = Math.max(margin, t.top - p.height - 6);
    panel.style.left = `${left}px`;
    panel.style.top = `${top}px`;
  }
}
