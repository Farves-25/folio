import { describe, expect, it } from 'vitest';
import type { Annotation, Book, InkAnnotation, TextMarkupAnnotation } from '../core/models';
import { invertOps } from '../core/store/slices/annotations.store';
import { annotationsToMarkdown } from './export/markdown-export';
import { parsePageRange } from './export/print';
import { annotationBounds, apply, hitTest, invert, marksFor, normRect, translate, wrapLines } from './geometry';
import { cleanText, mergeLineRects } from './selection';

/** Unrotated US-letter page: PDF y up → view y down. */
const T = [1, 0, 0, -1, 0, 792];

const base = { bookId: 'b', page: 1, color: 'yellow' as const, opacity: 1, comment: '', tags: [], createdAt: 1, updatedAt: 1 };
const hl: TextMarkupAnnotation = { ...base, id: 'h', type: 'highlight', rects: [[100, 700, 200, 712]], text: 'quiet reading' };
const ink: InkAnnotation = {
  ...base,
  id: 'i',
  type: 'ink',
  tool: 'pen',
  width: 2,
  strokes: [{ points: [[100, 100, 0.5], [150, 100, 0.5]] }],
  bounds: [98, 98, 152, 102],
};

describe('transforms', () => {
  it('maps PDF space to view space and back', () => {
    expect(apply(T, 100, 700)).toEqual([100, 92]);
    const [x, y] = apply(invert(T), 100, 92);
    expect(x).toBeCloseTo(100);
    expect(y).toBeCloseTo(700);
  });

  it('handles rotated pages', () => {
    // 90° rotation as pdf.js produces for /Rotate 90 on a 612×792 page.
    const R = [0, 1, 1, 0, 0, 0];
    const [x, y] = apply(invert(R), ...apply(R, 50, 80));
    expect([x, y]).toEqual([50, 80]);
  });
});

describe('geometry', () => {
  it('normalises and bounds', () => {
    expect(normRect([5, 9, 1, 2])).toEqual([1, 2, 5, 9]);
    expect(annotationBounds(hl)).toEqual([100, 700, 200, 712]);
  });

  it('translates every kind of geometry', () => {
    expect((translate(hl, 10, -5) as TextMarkupAnnotation).rects[0]).toEqual([110, 695, 210, 707]);
    const moved = translate(ink, 5, 5) as InkAnnotation;
    expect(moved.strokes[0]?.points[0]).toEqual([105, 105, 0.5]);
    expect(moved.bounds).toEqual([103, 103, 157, 107]);
  });

  it('hit-tests strokes near the line only', () => {
    const [x, y] = apply(T, 125, 100);
    expect(hitTest(ink, T, [x, y], 2)).toBe(true);
    expect(hitTest(ink, T, [x, y + 20], 2)).toBe(false);
    expect(hitTest(hl, T, apply(T, 150, 706), 2)).toBe(true);
  });

  it('builds marks: multiply on paper, translucent on dark pages', () => {
    const light = marksFor(hl, T, false)[0];
    const dark = marksFor(hl, T, true)[0];
    expect(light?.kind === 'path' && light.blend).toBe('multiply');
    expect(dark?.kind === 'path' && dark.blend).toBe('normal');
    expect(dark?.kind === 'path' && dark.opacity).toBeLessThan(0.5);
  });

  it('wraps text, breaking words that are too long', () => {
    const measure = (s: string): number => s.length;
    expect(wrapLines('one two three', 7, measure)).toEqual(['one two', 'three']);
    expect(wrapLines('abcdefghij', 4, measure)).toEqual(['abcd', 'efgh', 'ij']);
    expect(wrapLines('a\nb', 10, measure)).toEqual(['a', 'b']);
  });
});

describe('selection', () => {
  it('merges span rects into one rect per line', () => {
    const lines = mergeLineRects([
      { x: 10, y: 10, w: 40, h: 12 },
      { x: 52, y: 10.5, w: 30, h: 12 },
      { x: 10, y: 30, w: 50, h: 12 },
      { x: 0, y: 0, w: 500, h: 700 }, // the whole layer: dropped
    ]);
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatchObject({ x: 10, w: 72 });
  });

  it('cleans text-layer whitespace and hyphenation', () => {
    expect(cleanText('  slow-\n  reading \n is  good ')).toBe('slowreading is good');
  });
});

describe('history', () => {
  it('inverts operations in reverse order', () => {
    const after = { ...hl, color: 'blue' as const };
    const ops = invertOps([
      { kind: 'create', after: ink },
      { kind: 'update', before: hl, after },
    ]);
    expect(ops).toEqual([
      { kind: 'update', before: after, after: hl },
      { kind: 'delete', before: ink },
    ]);
  });
});

describe('export helpers', () => {
  it('parses print ranges', () => {
    expect(parsePageRange('1-3, 7, 9-', 11)).toEqual([1, 2, 3, 7, 9, 10, 11]);
    expect(parsePageRange('5-2', 10)).toEqual([2, 3, 4, 5]);
    expect(parsePageRange('abc, 0, 40', 10)).toEqual([]);
  });

  it('writes a Markdown summary grouped by chapter', () => {
    const book = { title: 'Slow *Reading*', author: 'Iris' } as Book;
    const notes: Annotation[] = [
      { ...hl, page: 4, comment: 'Key idea' },
      { ...base, id: 's', page: 2, type: 'sticky', point: [10, 10], text: 'Reread' },
    ];
    const md = annotationsToMarkdown(book, notes, { chapterAt: (p) => (p < 3 ? 'One' : 'Two'), now: new Date('2026-12-10') });
    expect(md).toContain('# Slow *Reading*');
    expect(md.indexOf('## One')).toBeLessThan(md.indexOf('## Two'));
    expect(md).toContain('> quiet reading');
    expect(md).toContain('💬 Key idea');
    expect(md).toContain('**Sticky note:** Reread');
  });
});
