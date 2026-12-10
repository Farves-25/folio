import { Directive, input, linkedSignal, output } from '@angular/core';

/**
 * Drag (pointer) or arrow-key handle that reports a new panel width.
 * Usage: <div foResizeHandle [width]="w" [min]="200" [max]="400" (resized)="set($event)"></div>
 */
@Directive({
  selector: '[foResizeHandle]',
  host: {
    role: 'separator',
    tabindex: '0',
    'aria-orientation': 'vertical',
    '[attr.aria-valuenow]': 'width()',
    '[attr.aria-valuemin]': 'min()',
    '[attr.aria-valuemax]': 'max()',
    '[attr.aria-label]': 'label()',
    class: 'touch-none',
    '(pointerdown)': 'onPointerDown($event)',
    '(keydown)': 'onKeydown($event)',
    '(dblclick)': 'reset.emit()',
  },
})
export class ResizeHandleDirective {
  readonly width = input.required<number>();
  readonly min = input(160);
  readonly max = input(600);
  readonly label = input('Resize panel');
  /** +1 when the panel grows as the pointer moves right (left-hand panels), -1 for right-hand panels. */
  readonly direction = input<1 | -1>(1);
  readonly resized = output<number>();
  readonly reset = output<void>();

  /** Follows `width`, but also holds values emitted before the parent re-renders (fast key repeat). */
  private readonly current = linkedSignal(() => this.width());

  private emit(value: number): void {
    const clamped = Math.min(this.max(), Math.max(this.min(), value));
    this.current.set(clamped);
    this.resized.emit(clamped);
  }

  protected onPointerDown(event: PointerEvent): void {
    if (event.button !== 0) return;
    event.preventDefault();
    const target = event.currentTarget as HTMLElement;
    target.setPointerCapture(event.pointerId);
    const startX = event.clientX;
    const startWidth = this.width();
    document.documentElement.classList.add('cursor-col-resize', 'select-none');
    const move = (e: PointerEvent): void => {
      const next = startWidth + (e.clientX - startX) * this.direction();
      this.emit(next);
    };
    const up = (): void => {
      target.removeEventListener('pointermove', move);
      target.removeEventListener('pointerup', up);
      target.removeEventListener('pointercancel', up);
      document.documentElement.classList.remove('cursor-col-resize', 'select-none');
    };
    target.addEventListener('pointermove', move);
    target.addEventListener('pointerup', up);
    target.addEventListener('pointercancel', up);
  }

  protected onKeydown(event: KeyboardEvent): void {
    const step = event.shiftKey ? 48 : 16;
    let next: number | null = null;
    if (event.key === 'ArrowLeft') next = this.current() - step * this.direction();
    if (event.key === 'ArrowRight') next = this.current() + step * this.direction();
    if (event.key === 'Home') next = this.min();
    if (event.key === 'End') next = this.max();
    if (next === null) return;
    event.preventDefault();
    this.emit(next);
  }
}
