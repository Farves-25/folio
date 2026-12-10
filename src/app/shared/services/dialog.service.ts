import { Injectable, signal } from '@angular/core';

export interface ConfirmOptions {
  readonly title: string;
  readonly message?: string;
  readonly confirmLabel?: string;
  readonly cancelLabel?: string;
  readonly danger?: boolean;
}

export interface PromptOptions {
  readonly title: string;
  readonly label: string;
  readonly value?: string;
  readonly placeholder?: string;
  readonly confirmLabel?: string;
}

export type DialogRequest =
  | { readonly kind: 'confirm'; readonly options: ConfirmOptions; readonly resolve: (ok: boolean) => void }
  | { readonly kind: 'prompt'; readonly options: PromptOptions; readonly resolve: (value: string | null) => void };

/** Promise-based confirm/prompt, rendered by DialogHostComponent with a native <dialog>. */
@Injectable({ providedIn: 'root' })
export class DialogService {
  private readonly queue: DialogRequest[] = [];
  readonly current = signal<DialogRequest | null>(null);

  confirm(options: ConfirmOptions): Promise<boolean> {
    return new Promise((resolve) => this.enqueue({ kind: 'confirm', options, resolve }));
  }

  prompt(options: PromptOptions): Promise<string | null> {
    return new Promise((resolve) => this.enqueue({ kind: 'prompt', options, resolve }));
  }

  /** Called by the host when the current dialog closes. */
  settle(result: boolean | string | null): void {
    const req = this.current();
    if (!req) return;
    if (req.kind === 'confirm') req.resolve(result === true);
    else req.resolve(typeof result === 'string' ? result : null);
    this.current.set(this.queue.shift() ?? null);
  }

  private enqueue(req: DialogRequest): void {
    if (this.current()) this.queue.push(req);
    else this.current.set(req);
  }
}
