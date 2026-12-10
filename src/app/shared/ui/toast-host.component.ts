import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { ToastService } from '../services/toast.service';
import { IconComponent } from './icon.component';

@Component({
  selector: 'fo-toast-host',
  imports: [IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <ol
      class="pointer-events-none fixed inset-x-0 bottom-4 z-[70] flex flex-col items-center gap-2 px-4 sm:bottom-6"
      aria-live="polite"
      aria-relevant="additions"
    >
      @for (toast of toasts.toasts(); track toast.id) {
        <li
          class="toast-in pointer-events-auto flex max-w-md items-center gap-3 rounded-xl border border-line bg-surface-raised py-2.5 pl-4 pr-2 text-sm text-ink shadow-lg"
          [attr.role]="toast.kind === 'error' ? 'alert' : 'status'"
          (mouseenter)="toasts.pause(toast.id)"
          (mouseleave)="toasts.resume(toast.id)"
          (focusin)="toasts.pause(toast.id)"
          (focusout)="toasts.resume(toast.id)"
        >
          @switch (toast.kind) {
            @case ('success') {
              <fo-icon name="check" [size]="16" class="text-success" />
            }
            @case ('error') {
              <fo-icon name="alert" [size]="16" class="text-danger" />
            }
            @default {
              <fo-icon name="info" [size]="16" class="text-ink-muted" />
            }
          }
          <span class="min-w-0 flex-1">{{ toast.message }}</span>
          @if (toast.action; as action) {
            <button type="button" class="btn-ghost h-8 px-3 font-medium text-accent" (click)="toasts.runAction(toast.id)">
              {{ action.label }}
            </button>
          }
          <button type="button" class="icon-btn h-8 w-8" aria-label="Dismiss" (click)="toasts.dismiss(toast.id)">
            <fo-icon name="x" [size]="15" />
          </button>
        </li>
      }
    </ol>
  `,
})
export class ToastHostComponent {
  protected readonly toasts = inject(ToastService);
}
