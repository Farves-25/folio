import { Injectable, computed, inject, signal } from '@angular/core';
import type { Annotation, AnnotationOp, Id } from '../core/models';
import { AppStore } from '../core/store/app-store';
import { newId } from '../core/util/id';
import { ToastService } from '../shared/services/toast.service';
import { annotationBounds } from './geometry';
export { annotationText } from './annotation-text';

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

/** An annotation before it has an id and timestamps. */
export type AnnotationDraft = DistributiveOmit<Annotation, 'id' | 'createdAt' | 'updatedAt' | 'comment' | 'tags' | 'opacity'> & {
  readonly comment?: string;
  readonly tags?: readonly string[];
  readonly opacity?: number;
};

export interface AnnotationSelection {
  readonly bookId: Id;
  readonly ids: readonly Id[];
}

const TEXT_MARKUP = new Set(['highlight', 'underline', 'strikeout', 'squiggly']);

export function isTextMarkup(a: Annotation): a is Extract<Annotation, { type: 'highlight' | 'underline' | 'strikeout' | 'squiggly' }> {
  return TEXT_MARKUP.has(a.type);
}

/** Reading order on a page: top to bottom, then left to right (PDF y grows upwards). */
export function readingOrder(a: Annotation, b: Annotation): number {
  if (a.page !== b.page) return a.page - b.page;
  const ra = annotationBounds(a);
  const rb = annotationBounds(b);
  const dy = rb[3] - ra[3];
  return Math.abs(dy) > 2 ? dy : ra[0] - rb[0];
}

/**
 * Creating, editing and deleting annotations. Every change is one undoable
 * history step in the store, so undo/redo is persisted per book.
 */
@Injectable({ providedIn: 'root' })
export class AnnotationService {
  private readonly store = inject(AppStore);
  private readonly toast = inject(ToastService);

  /** Annotations grouped by book, in reading order. */
  readonly byBook = computed(() => {
    const map = new Map<Id, Annotation[]>();
    for (const a of Object.values(this.store.annotations.items())) {
      const list = map.get(a.bookId);
      if (list) list.push(a);
      else map.set(a.bookId, [a]);
    }
    for (const list of map.values()) list.sort(readingOrder);
    return map;
  });

  private readonly byPage = computed(() => {
    const map = new Map<string, Annotation[]>();
    for (const [bookId, list] of this.byBook()) {
      for (const a of list) {
        const key = `${bookId}|${a.page}`;
        const arr = map.get(key);
        if (arr) arr.push(a);
        else map.set(key, [a]);
      }
    }
    return map;
  });

  /** Currently selected annotations (in the reader). */
  readonly selection = signal<AnnotationSelection | null>(null);
  /** Text box being edited inline. */
  readonly editingText = signal<Id | null>(null);
  /** Set to focus the comment field of the selected annotation when its popover opens. */
  readonly focusComment = signal(false);

  readonly selected = computed(() => {
    const sel = this.selection();
    if (!sel) return [];
    const items = this.store.annotations.items();
    return sel.ids.map((id) => items[id]).filter((a): a is Annotation => !!a);
  });

  forBook(bookId: Id): readonly Annotation[] {
    return this.byBook().get(bookId) ?? [];
  }

  forPage(bookId: Id, page: number): readonly Annotation[] {
    return this.byPage().get(`${bookId}|${page}`) ?? [];
  }

  get(id: Id): Annotation | undefined {
    return this.store.annotations.items()[id];
  }

  canUndo(bookId: Id): boolean {
    return (this.store.annotations.history()[bookId]?.undo.length ?? 0) > 0;
  }

  canRedo(bookId: Id): boolean {
    return (this.store.annotations.history()[bookId]?.redo.length ?? 0) > 0;
  }

  create(drafts: readonly AnnotationDraft[], label: string): Annotation[] {
    if (!drafts.length) return [];
    const now = Date.now();
    const created = drafts.map(
      (d) => ({ comment: '', tags: [], opacity: 1, ...d, id: newId(), createdAt: now, updatedAt: now }) as Annotation,
    );
    const bookId = created[0]?.bookId;
    if (!bookId) return [];
    this.store.annotations.commit(
      bookId,
      label,
      created.map((after): AnnotationOp => ({ kind: 'create', after })),
    );
    return created;
  }

  /** Replace annotations with edited copies, as one step. Unchanged ones are skipped. */
  replace(changes: readonly Annotation[], label: string): void {
    const items = this.store.annotations.items();
    const now = Date.now();
    const ops: AnnotationOp[] = [];
    for (const next of changes) {
      const before = items[next.id];
      if (!before || before === next) continue;
      ops.push({ kind: 'update', before, after: { ...next, updatedAt: now } as Annotation });
    }
    const bookId = changes[0]?.bookId;
    if (bookId) this.store.annotations.commit(bookId, label, ops);
  }

  update<A extends Annotation>(id: Id, recipe: (a: A) => A, label: string): void {
    const a = this.get(id) as A | undefined;
    if (a) this.replace([recipe(a)], label);
  }

  remove(ids: readonly Id[], label?: string): void {
    const items = this.store.annotations.items();
    const doomed = ids.map((id) => items[id]).filter((a): a is Annotation => !!a);
    const bookId = doomed[0]?.bookId;
    if (!bookId) return;
    const name = label ?? (doomed.length === 1 ? `Delete ${typeLabel(doomed[0]!).toLowerCase()}` : `Delete ${doomed.length} annotations`);
    this.store.annotations.commit(
      bookId,
      name,
      doomed.map((before): AnnotationOp => ({ kind: 'delete', before })),
    );
    const sel = this.selection();
    if (sel) {
      const left = sel.ids.filter((id) => !ids.includes(id));
      this.selection.set(left.length ? { ...sel, ids: left } : null);
    }
  }

  undo(bookId: Id): void {
    const label = this.store.annotations.undo(bookId);
    this.pruneSelection();
    this.toast.show(label ? `Undid “${label}”` : 'Nothing to undo', { duration: 1800 });
  }

  redo(bookId: Id): void {
    const label = this.store.annotations.redo(bookId);
    this.pruneSelection();
    this.toast.show(label ? `Redid “${label}”` : 'Nothing to redo', { duration: 1800 });
  }

  select(bookId: Id, ids: readonly Id[]): void {
    this.editingText.set(null);
    this.selection.set(ids.length ? { bookId, ids } : null);
  }

  clearSelection(): void {
    if (this.selection()) this.selection.set(null);
    this.focusComment.set(false);
  }

  isSelected(id: Id): boolean {
    return this.selection()?.ids.includes(id) ?? false;
  }

  private pruneSelection(): void {
    const sel = this.selection();
    if (!sel) return;
    const items = this.store.annotations.items();
    const ids = sel.ids.filter((id) => !!items[id]);
    this.selection.set(ids.length ? { ...sel, ids } : null);
  }
}

export function typeLabel(a: Annotation): string {
  switch (a.type) {
    case 'highlight':
      return 'Highlight';
    case 'underline':
      return 'Underline';
    case 'strikeout':
      return 'Strikethrough';
    case 'squiggly':
      return 'Squiggly underline';
    case 'ink':
      return a.tool === 'highlighter' ? 'Marker stroke' : 'Drawing';
    case 'shape':
      return { rect: 'Rectangle', ellipse: 'Ellipse', line: 'Line', arrow: 'Arrow' }[a.shape];
    case 'textbox':
      return 'Text box';
    case 'sticky':
      return 'Sticky note';
    case 'stamp':
      return 'Stamp';
    case 'area':
      return 'Area highlight';
  }
}

