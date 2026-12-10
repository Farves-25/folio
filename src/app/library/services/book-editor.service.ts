import { Injectable, signal } from '@angular/core';
import type { Id } from '../../core/models';

/** Which book the "Edit details" dialog is showing (rendered once, in the shell). */
@Injectable({ providedIn: 'root' })
export class BookEditorService {
  readonly bookId = signal<Id | null>(null);

  open(id: Id): void {
    this.bookId.set(id);
  }

  close(): void {
    this.bookId.set(null);
  }
}
