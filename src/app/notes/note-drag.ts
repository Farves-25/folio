import type { Annotation } from '../core/models';

/** Marks a drag that carries a highlight; text/plain holds its Markdown quote. */
export const ANNOTATION_DRAG_TYPE = 'application/x-folio-annotation';

/**
 * Starts dragging an annotation as a note quote. A text area inserts the
 * text/plain payload at the drop point by itself, so the editor needs no
 * special drop handling.
 */
export function startAnnotationDrag(e: DragEvent, a: Annotation, quote: string): void {
  const dt = e.dataTransfer;
  if (!dt) return;
  dt.effectAllowed = 'copy';
  dt.setData(ANNOTATION_DRAG_TYPE, a.id);
  dt.setData('text/plain', `\n${quote}\n`);
}
