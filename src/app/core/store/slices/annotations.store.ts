import { Injectable, computed } from '@angular/core';
import type {
  Annotation,
  AnnotationColor,
  AnnotationHistory,
  AnnotationOp,
  AnnotationToolId,
  AnnotationToolState,
  AnnotationsSnapshot,
  AnnotationsState,
  EntityMap,
  HistoryEntry,
  Id,
  ShapeKind,
  StampKind,
} from '../../models';
import { newId } from '../../util/id';
import { clamp, omitKey } from '../../util/object';
import { Slice, entityBinding } from '../slice';

export const DEFAULT_TOOL_STATE: AnnotationToolState = {
  active: 'select',
  color: 'yellow',
  penSize: 2,
  highlighterSize: 12,
  opacity: 1,
  shape: 'rect',
  stamp: 'important',
  recentColors: [],
};

/** Undo steps kept per book (persisted). */
export const HISTORY_LIMIT = 100;

/**
 * Annotations, their per-book undo/redo history and the active tool.
 * Every edit goes through `commit`, which applies reversible operations and
 * records them, so undo/redo survive reloads and work across tabs.
 */
@Injectable({ providedIn: 'root' })
export class AnnotationsStore extends Slice<AnnotationsState, AnnotationsSnapshot> {
  constructor() {
    super({
      key: 'annotations',
      version: 1,
      initial: () => ({ tool: DEFAULT_TOOL_STATE, items: {}, history: {} }),
      toSnapshot: (s) => ({ tool: s.tool }),
      withSnapshot: (s, p) => ({ ...s, tool: p.tool }),
      entities: [
        entityBinding<AnnotationsState, 'annotations'>('annotations', (s) => s.items, (s, items) => ({ ...s, items })),
        entityBinding<AnnotationsState, 'history'>('history', (s) => s.history, (s, history) => ({ ...s, history })),
      ],
      migrations: {},
    });
  }

  readonly tool = this.select((s) => s.tool);
  readonly items = this.select((s) => s.items);

  readonly countByBook = computed(() => {
    const counts: Record<Id, number> = {};
    for (const a of Object.values(this.items())) counts[a.bookId] = (counts[a.bookId] ?? 0) + 1;
    return counts;
  });

  setTool(active: AnnotationToolId): void {
    this.patchTool('setTool', { active });
  }

  setColor(color: AnnotationColor): void {
    this.update('setColor', (s) => {
      const isCustom = color.startsWith('#');
      const recentColors = isCustom ? [color, ...s.tool.recentColors.filter((c) => c !== color)].slice(0, 6) : s.tool.recentColors;
      return { ...s, tool: { ...s.tool, color, recentColors } };
    });
  }

  setPenSize(size: number): void {
    this.patchTool('setPenSize', { penSize: clamp(size, 0.5, 24) });
  }

  setHighlighterSize(size: number): void {
    this.patchTool('setHighlighterSize', { highlighterSize: clamp(size, 4, 48) });
  }

  setOpacity(opacity: number): void {
    this.patchTool('setOpacity', { opacity: clamp(opacity, 0.1, 1) });
  }

  setShape(shape: ShapeKind): void {
    this.patchTool('setShape', { shape });
  }

  setStamp(stamp: StampKind): void {
    this.patchTool('setStamp', { stamp });
  }

  readonly history = this.select((s) => s.history);

  /** Apply operations to one book's annotations as a single undoable step. */
  commit(bookId: Id, label: string, ops: readonly AnnotationOp[]): void {
    if (!ops.length) return;
    const entry: HistoryEntry = { id: newId(), label, at: Date.now(), ops };
    this.update('commit', (s) => {
      const h = s.history[bookId];
      const undo = [...(h?.undo ?? []), entry].slice(-HISTORY_LIMIT);
      return withHistory({ ...s, items: applyOps(s.items, ops) }, bookId, undo, []);
    });
  }

  /** Revert the last step; returns its label, or null when there is nothing to undo. */
  undo(bookId: Id): string | null {
    const h = this.state().history[bookId];
    const entry = h?.undo.at(-1);
    if (!h || !entry) return null;
    this.update('undo', (s) =>
      withHistory({ ...s, items: applyOps(s.items, invertOps(entry.ops)) }, bookId, h.undo.slice(0, -1), [...h.redo, entry]),
    );
    return entry.label;
  }

  /** Re-apply the last undone step; returns its label, or null. */
  redo(bookId: Id): string | null {
    const h = this.state().history[bookId];
    const entry = h?.redo.at(-1);
    if (!h || !entry) return null;
    this.update('redo', (s) =>
      withHistory({ ...s, items: applyOps(s.items, entry.ops) }, bookId, [...h.undo, entry], h.redo.slice(0, -1)),
    );
    return entry.label;
  }

  /** Cascade when books are purged: drops their annotations and history. */
  removeBooks(bookIds: readonly Id[]): void {
    const doomed = new Set(bookIds);
    this.update('removeBooks', (s) => {
      let items = s.items;
      for (const a of Object.values(s.items)) if (doomed.has(a.bookId)) items = omitKey(items, a.id);
      let history = s.history;
      for (const id of bookIds) history = omitKey(history, id);
      return items === s.items && history === s.history ? s : { ...s, items, history };
    });
  }

  private patchTool(action: string, patch: Partial<AnnotationToolState>): void {
    this.update(action, (s) => {
      const changed = (Object.keys(patch) as (keyof AnnotationToolState)[]).some((k) => patch[k] !== s.tool[k]);
      return changed ? { ...s, tool: { ...s.tool, ...patch } } : s;
    });
  }
}

function applyOps(items: EntityMap<Annotation>, ops: readonly AnnotationOp[]): EntityMap<Annotation> {
  let next = items;
  for (const op of ops) {
    if (op.kind === 'delete') next = omitKey(next, op.before.id);
    else next = { ...next, [op.after.id]: op.after };
  }
  return next;
}

/** The operations that undo `ops`, in reverse order. */
export function invertOps(ops: readonly AnnotationOp[]): AnnotationOp[] {
  return [...ops].reverse().map((op): AnnotationOp => {
    switch (op.kind) {
      case 'create':
        return { kind: 'delete', before: op.after };
      case 'delete':
        return { kind: 'create', after: op.before };
      case 'update':
        return { kind: 'update', before: op.after, after: op.before };
    }
  });
}

function withHistory(
  s: AnnotationsState,
  bookId: Id,
  undo: readonly HistoryEntry[],
  redo: readonly HistoryEntry[],
): AnnotationsState {
  const row: AnnotationHistory = { id: bookId, undo, redo, updatedAt: Date.now() };
  return { ...s, history: { ...s.history, [bookId]: row } };
}
