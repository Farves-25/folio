import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  Injector,
  afterNextRender,
  computed,
  inject,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { IconComponent, type IconName } from './icon.component';

let nextId = 0;

/**
 * Trigger button + non-modal panel in the top layer (Popover API) for
 * free-form content such as sliders or a small form. Light-dismiss and Esc
 * close it; focus moves into the panel and back to the trigger.
 */
@Component({
  selector: 'fo-popover',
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
      aria-haspopup="dialog"
      [attr.aria-expanded]="open()"
      [attr.aria-controls]="panelId"
      (click)="toggle($event)"
    >
      @if (icon(); as i) {
        <fo-icon [name]="i" [size]="iconSize()" />
      }
      @if (text()) {
        <span>{{ text() }}</span>
      }
    </button>
    <div
      #panel
      popover="auto"
      [id]="panelId"
      role="dialog"
      [attr.aria-label]="label()"
      class="menu-panel p-0"
      [style.width]="width()"
      (toggle)="onToggle($event)"
      (keydown.escape)="close()"
    >
      @if (open()) {
        <ng-content />
      }
    </div>
  `,
})
export class PopoverComponent {
  readonly label = input.required<string>();
  readonly icon = input<IconName | null>(null);
  readonly iconSize = input(18);
  readonly text = input('');
  /** Visible text comes first in the accessible name (WCAG 2.5.3, label in name). */
  protected readonly triggerName = computed(() => (this.text() ? `${this.text()}, ${this.label()}` : this.label()));
  readonly triggerClass = input('icon-btn');
  readonly align = input<'start' | 'end' | 'center'>('end');
  readonly width = input<string | null>(null);
  readonly opened = output<void>();

  private readonly injector = inject(Injector);
  protected readonly panelId = `fo-pop-${++nextId}`;
  protected readonly open = signal(false);
  private readonly trigger = viewChild.required<ElementRef<HTMLButtonElement>>('trigger');
  private readonly panel = viewChild.required<ElementRef<HTMLElement>>('panel');

  protected toggle(event: MouseEvent): void {
    event.preventDefault();
    event.stopPropagation();
    if (this.open()) this.close();
    else this.show();
  }

  show(): void {
    this.open.set(true);
    afterNextRender(
      {
        write: () => {
          const panel = this.panel().nativeElement;
          if (!panel.matches(':popover-open')) panel.showPopover();
          this.position();
          panel.querySelector<HTMLElement>('[autofocus], input, button, select, textarea')?.focus();
          this.opened.emit();
        },
      },
      { injector: this.injector },
    );
  }

  close(): void {
    const panel = this.panel().nativeElement;
    if (panel.matches(':popover-open')) panel.hidePopover();
    this.trigger().nativeElement.focus();
  }

  protected onToggle(event: Event): void {
    this.open.set((event as ToggleEvent).newState === 'open');
  }

  private position(): void {
    const t = this.trigger().nativeElement.getBoundingClientRect();
    const panel = this.panel().nativeElement;
    const p = panel.getBoundingClientRect();
    const margin = 8;
    let left = this.align() === 'end' ? t.right - p.width : this.align() === 'center' ? t.left + t.width / 2 - p.width / 2 : t.left;
    left = Math.min(Math.max(margin, left), window.innerWidth - p.width - margin);
    let top = t.bottom + 6;
    if (top + p.height > window.innerHeight - margin) top = Math.max(margin, t.top - p.height - 6);
    panel.style.left = `${left}px`;
    panel.style.top = `${top}px`;
  }
}
