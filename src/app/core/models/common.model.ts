/** Opaque identifier (crypto.randomUUID()). */
export type Id = string;

/** Milliseconds since the Unix epoch. All persisted timestamps use this. */
export type Timestamp = number;

/**
 * A rectangle in PDF user space: points (1/72 in), origin bottom-left of the
 * unrotated page, as [x1, y1, x2, y2] with x1 < x2 and y1 < y2.
 * Annotations are stored in this space so they survive zoom, resize and DPI changes.
 */
export type PdfRect = readonly [x1: number, y1: number, x2: number, y2: number];

/** A point in PDF user space. */
export type PdfPoint = readonly [x: number, y: number];

/** Named highlight palette. Rendered through theme-aware CSS variables. */
export const PALETTE_COLORS = ['yellow', 'green', 'blue', 'pink', 'purple', 'orange', 'red', 'teal'] as const;
export type PaletteColor = (typeof PALETTE_COLORS)[number];

/** A palette key, or a custom hex colour picked by the user. */
export type AnnotationColor = PaletteColor | `#${string}`;

/** Every persisted entity carries an id and bookkeeping timestamps. */
export interface Entity {
  readonly id: Id;
  readonly createdAt: Timestamp;
  readonly updatedAt: Timestamp;
}
