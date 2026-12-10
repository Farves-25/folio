import { ChangeDetectionStrategy, Component, ElementRef, effect, inject, signal, viewChild } from '@angular/core';
import { DialogService } from '../services/dialog.service';

@Component({
  selector: 'fo-dialog-host',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <dialog
      #dlg
      class="modal w-[min(92vw,26rem)]"
      [attr.aria-labelledby]="'dialog-title'"
      (close)="onClose()"
      (cancel)="result = null"
    >
      @if (dialogs.current(); as req) {
        <form method="dialog" class="flex flex-col gap-4 p-6" (submit)="submit($event)">
          <h2 id="dialog-title" class="font-serif text-xl text-ink">{{ req.options.title }}</h2>
          @if (req.kind === 'confirm') {
            @if (req.options.message) {
              <p class="text-sm leading-relaxed text-ink-muted">{{ req.options.message }}</p>
            }
          } @else {
            <label class="flex flex-col gap-1.5 text-sm text-ink-muted">
              {{ req.options.label }}
              <input
                #promptInput
                class="field"
                [value]="value()"
                [placeholder]="req.options.placeholder ?? ''"
                (input)="value.set(promptInput.value)"
                autocomplete="off"
              />
            </label>
          }
          <div class="mt-2 flex justify-end gap-2">
            <button type="button" class="btn-secondary" (click)="close(null)">
              {{ req.kind === 'confirm' ? (req.options.cancelLabel ?? 'Cancel') : 'Cancel' }}
            </button>
            <button
              type="submit"
              [class]="req.kind === 'confirm' && req.options.danger ? 'btn-danger' : 'btn-primary'"
              [disabled]="req.kind === 'prompt' && !value().trim()"
              autofocus
            >
              {{ req.options.confirmLabel ?? (req.kind === 'confirm' ? 'Confirm' : 'Save') }}
            </button>
          </div>
        </form>
      }
    </dialog>
  `,
})
export class DialogHostComponent {
  protected readonly dialogs = inject(DialogService);
  private readonly dlg = viewChild.required<ElementRef<HTMLDialogElement>>('dlg');
  protected readonly value = signal('');
  protected result: boolean | string | null = null;

  constructor() {
    effect(() => {
      const req = this.dialogs.current();
      const el = this.dlg().nativeElement;
      if (req && !el.open) {
        this.result = null;
        this.value.set(req.kind === 'prompt' ? (req.options.value ?? '') : '');
        el.showModal();
        if (req.kind === 'prompt') queueMicrotask(() => el.querySelector('input')?.select());
      }
    });
  }

  protected submit(event: Event): void {
    event.preventDefault();
    const req = this.dialogs.current();
    if (!req) return;
    this.close(req.kind === 'confirm' ? true : this.value().trim());
  }

  protected close(result: boolean | string | null): void {
    this.result = result;
    this.dlg().nativeElement.close();
  }

  protected onClose(): void {
    const result = this.result;
    this.result = null;
    this.dialogs.settle(result);
    // A queued dialog becomes current; the effect re-opens the element.
  }
}
