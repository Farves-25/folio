import { Injectable, signal } from '@angular/core';
import { newId } from '../../core/util/id';

export type ToastKind = 'info' | 'success' | 'error';

export interface ToastAction {
  readonly label: string;
  readonly run: () => void;
}

export interface Toast {
  readonly id: string;
  readonly message: string;
  readonly kind: ToastKind;
  readonly action: ToastAction | null;
  readonly duration: number;
}

export interface ToastOptions {
  readonly kind?: ToastKind;
  readonly action?: ToastAction;
  /** ms; 0 keeps it until dismissed. */
  readonly duration?: number;
  /** Fired when the toast goes away without its action being used. */
  readonly onExpire?: () => void;
}

const MAX_VISIBLE = 4;

@Injectable({ providedIn: 'root' })
export class ToastService {
  private readonly _toasts = signal<readonly Toast[]>([]);
  readonly toasts = this._toasts.asReadonly();
  private readonly timers = new Map<string, { timer: ReturnType<typeof setTimeout> | null; remaining: number; started: number }>();
  private readonly expiry = new Map<string, () => void>();

  show(message: string, options: ToastOptions = {}): string {
    const id = newId();
    const duration = options.duration ?? (options.action ? 8000 : options.kind === 'error' ? 7000 : 4000);
    const toast: Toast = { id, message, kind: options.kind ?? 'info', action: options.action ?? null, duration };
    if (options.onExpire) this.expiry.set(id, options.onExpire);
    this._toasts.update((list) => {
      const next = [...list, toast];
      // Overflowing toasts expire (and run their expiry callbacks) oldest first.
      while (next.length > MAX_VISIBLE) {
        const old = next.shift();
        if (old) queueMicrotask(() => this.dismiss(old.id));
      }
      return next;
    });
    if (duration > 0) this.startTimer(id, duration);
    return id;
  }

  success(message: string, options: Omit<ToastOptions, 'kind'> = {}): string {
    return this.show(message, { ...options, kind: 'success' });
  }

  error(message: string, options: Omit<ToastOptions, 'kind'> = {}): string {
    return this.show(message, { ...options, kind: 'error' });
  }

  runAction(id: string): void {
    const toast = this._toasts().find((t) => t.id === id);
    this.expiry.delete(id);
    this.remove(id);
    toast?.action?.run();
  }

  dismiss(id: string): void {
    const onExpire = this.expiry.get(id);
    this.expiry.delete(id);
    this.remove(id);
    onExpire?.();
  }

  /** Pause auto-dismiss while hovered/focused, so the Undo button can't vanish under the pointer. */
  pause(id: string): void {
    const t = this.timers.get(id);
    if (!t || t.timer === null) return;
    clearTimeout(t.timer);
    t.remaining -= Date.now() - t.started;
    t.timer = null;
  }

  resume(id: string): void {
    const t = this.timers.get(id);
    if (!t || t.timer !== null) return;
    this.startTimer(id, Math.max(1500, t.remaining));
  }

  /** Expire every pending toast now (used before the page unloads). */
  expireAll(): void {
    for (const t of this._toasts()) this.dismiss(t.id);
  }

  private startTimer(id: string, ms: number): void {
    const timer = setTimeout(() => this.dismiss(id), ms);
    this.timers.set(id, { timer, remaining: ms, started: Date.now() });
  }

  private remove(id: string): void {
    const t = this.timers.get(id);
    if (t?.timer) clearTimeout(t.timer);
    this.timers.delete(id);
    this._toasts.update((list) => list.filter((x) => x.id !== id));
  }
}
