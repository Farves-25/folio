import type { AnnotationColor, Entity, Id, PdfPoint, PdfRect, Timestamp } from './common.model';

export type TextMarkupKind = 'highlight' | 'underline' | 'strikeout' | 'squiggly';
export type ShapeKind = 'rect' | 'ellipse' | 'line' | 'arrow';
export type StampKind = 'important' | 'review' | 'question' | 'done' | 'idea';

interface AnnotationBase extends Entity {
  readonly bookId: Id;
  /** 1-based page number. */
  readonly page: number;
  readonly color: AnnotationColor;
  /** 0–1 */
  readonly opacity: number;
  /** Optional comment attached to any annotation. */
  readonly comment: string;
  readonly tags: readonly string[];
}

/** Highlight / underline / strikeout / squiggly over selected text. */
export interface TextMarkupAnnotation extends AnnotationBase {
  readonly type: TextMarkupKind;
  /** One rect per line fragment, PDF user space. */
  readonly rects: readonly PdfRect[];
  /** The selected text, for search, export and the highlights dashboard. */
  readonly text: string;
}

/** A point with stylus pressure (0–1; 0.5 for mouse/touch). */
export type InkPoint = readonly [x: number, y: number, pressure: number];

export interface InkStroke {
  readonly points: readonly InkPoint[];
}

export interface InkAnnotation extends AnnotationBase {
  readonly type: 'ink';
  readonly tool: 'pen' | 'highlighter';
  /** Base stroke width in PDF points. */
  readonly width: number;
  readonly strokes: readonly InkStroke[];
  /** Cached bounds for hit-testing and lasso. */
  readonly bounds: PdfRect;
}

export interface ShapeAnnotation extends AnnotationBase {
  readonly type: 'shape';
  readonly shape: ShapeKind;
  /** rect/ellipse: bounding box. line/arrow: from (x1,y1) to (x2,y2), may be unordered. */
  readonly geometry: readonly [x1: number, y1: number, x2: number, y2: number];
  readonly strokeWidth: number;
  readonly fill: AnnotationColor | null;
}

export interface TextBoxAnnotation extends AnnotationBase {
  readonly type: 'textbox';
  readonly rect: PdfRect;
  readonly text: string;
  readonly fontSize: number;
}

export interface StickyNoteAnnotation extends AnnotationBase {
  readonly type: 'sticky';
  readonly point: PdfPoint;
  readonly text: string;
}

export interface StampAnnotation extends AnnotationBase {
  readonly type: 'stamp';
  readonly stamp: StampKind;
  readonly rect: PdfRect;
}

/** Rectangular region over an image, diagram or scanned page. */
export interface AreaAnnotation extends AnnotationBase {
  readonly type: 'area';
  readonly rect: PdfRect;
}

export type Annotation =
  | TextMarkupAnnotation
  | InkAnnotation
  | ShapeAnnotation
  | TextBoxAnnotation
  | StickyNoteAnnotation
  | StampAnnotation
  | AreaAnnotation;

export type AnnotationType = Annotation['type'];

/** Undo/redo is recorded as reversible operations, persisted per book. */
export type AnnotationOp =
  | { readonly kind: 'create'; readonly after: Annotation }
  | { readonly kind: 'update'; readonly before: Annotation; readonly after: Annotation }
  | { readonly kind: 'delete'; readonly before: Annotation };

export interface HistoryEntry {
  readonly id: Id;
  /** Human label, e.g. "Highlight", "Erase 3 strokes". */
  readonly label: string;
  readonly at: Timestamp;
  readonly ops: readonly AnnotationOp[];
}

export interface AnnotationHistory {
  /** Keyed by book; stored as one row per book in the `history` table. */
  readonly id: Id;
  readonly undo: readonly HistoryEntry[];
  readonly redo: readonly HistoryEntry[];
  readonly updatedAt: Timestamp;
}

export type AnnotationToolId =
  | 'select'
  | 'highlight'
  | 'underline'
  | 'strikeout'
  | 'squiggly'
  | 'pen'
  | 'highlighter'
  | 'eraser'
  | 'lasso'
  | 'shape'
  | 'textbox'
  | 'sticky'
  | 'stamp'
  | 'area';

export interface AnnotationToolState {
  readonly active: AnnotationToolId;
  readonly color: AnnotationColor;
  readonly penSize: number;
  readonly highlighterSize: number;
  readonly opacity: number;
  readonly shape: ShapeKind;
  readonly stamp: StampKind;
  /** Recently used custom colours, most recent first. */
  readonly recentColors: readonly AnnotationColor[];
}
