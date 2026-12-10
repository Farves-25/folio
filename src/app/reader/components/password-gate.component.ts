import { ChangeDetectionStrategy, Component, ElementRef, afterNextRender, effect, input, output, signal, viewChild } from '@angular/core';
import { IconComponent } from '../../shared/ui/icon.component';

/** Asks for the password of an encrypted PDF. The password stays in memory for this tab only. */
@Component({
  selector: 'fo-password-gate',
  imports: [IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex h-full items-center justify-center p-6' },
  template: `
    <form class="rise-in flex w-full max-w-sm flex-col items-center gap-5 rounded-2xl border border-line bg-surface-raised p-8 text-center shadow-lg" (submit)="$event.preventDefault(); submit()">
      <span class="flex h-14 w-14 items-center justify-center rounded-full bg-accent-soft text-accent">
        <fo-icon name="lock" [size]="26" />
      </span>
      <div>
        <h2 class="font-serif text-2xl text-ink">This PDF is locked</h2>
        <p class="mt-1.5 text-sm leading-relaxed text-ink-muted">Enter its password to open “{{ title() }}”. Folio never saves it: you will be asked again after a reload.</p>
      </div>
      <label class="w-full text-left">
        <span class="sr-only">Password</span>
        <input
          #pw
          type="password"
          class="field h-10"
          placeholder="Password"
          autocomplete="off"
          [attr.aria-invalid]="wrong()"
          aria-describedby="pw-error"
          (input)="dirty.set(true)"
        />
      </label>
      <p id="pw-error" class="-mt-3 min-h-4 text-xs text-danger" aria-live="assertive">
        @if (wrong() && !dirty()) {
          That password didn't work. Try again.
        }
      </p>
      <button type="submit" class="btn-primary h-10 w-full" [disabled]="busy()">
        @if (busy()) {
          Unlocking…
        } @else {
          Unlock
        }
      </button>
    </form>
  `,
})
export class PasswordGateComponent {
  readonly title = input('');
  readonly wrong = input(false);
  readonly busy = input(false);
  readonly unlock = output<string>();
  protected readonly dirty = signal(false);
  private readonly input = viewChild.required<ElementRef<HTMLInputElement>>('pw');

  constructor() {
    afterNextRender(() => this.input().nativeElement.focus());
    // A rejected password stays selected, ready to be retyped.
    effect(() => {
      if (!this.wrong() || this.busy()) return;
      const el = this.input().nativeElement;
      el.focus();
      el.select();
    });
  }

  protected submit(): void {
    const value = this.input().nativeElement.value;
    if (!value) return;
    this.dirty.set(false);
    this.unlock.emit(value);
  }
}
