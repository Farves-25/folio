import type { Annotation } from '../core/models';

/** The text an annotation carries (selected text, note text), for lists and export. */
export function annotationText(a: Annotation): string {
  switch (a.type) {
    case 'highlight':
    case 'underline':
    case 'strikeout':
    case 'squiggly':
    case 'textbox':
    case 'sticky':
      return a.text;
    default:
      return '';
  }
}
