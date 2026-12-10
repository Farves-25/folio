import { describe, expect, it } from 'vitest';
import type { PageText } from '../reader-session';
import { findInText, splitIntoItems } from './search.service';

function page(...items: string[]): PageText {
  const starts: number[] = [];
  let text = '';
  for (const item of items) {
    starts.push(text.length);
    text += item;
  }
  return { text, starts, items };
}

const loose = { caseSensitive: false, wholeWord: false };

describe('findInText', () => {
  it('ignores case and accents but keeps offsets on the original text', () => {
    const p = page('Le Café ', 'CAFE noir');
    const hits = findInText(p, 'cafe', loose);
    expect(hits).toEqual([
      { start: 3, end: 7 },
      { start: 8, end: 12 },
    ]);
    expect(p.text.slice(3, 7)).toBe('Café');
  });

  it('respects case sensitivity', () => {
    expect(findInText(page('Reading reading'), 'reading', { caseSensitive: true, wholeWord: false })).toEqual([{ start: 8, end: 15 }]);
  });

  it('matches whole words only when asked', () => {
    const p = page('read reader reread read.');
    expect(findInText(p, 'read', loose)).toHaveLength(4);
    expect(findInText(p, 'read', { caseSensitive: false, wholeWord: true })).toEqual([
      { start: 0, end: 4 },
      { start: 19, end: 23 },
    ]);
  });

  it('treats any run of whitespace in the query as one space', () => {
    expect(findInText(page('slow  ', 'reading'), 'slow   reading', loose)).toEqual([]);
    expect(findInText(page('slow ', 'reading'), 'slow   reading', loose)).toEqual([{ start: 0, end: 12 }]);
  });

  it('returns nothing for an empty query', () => {
    expect(findInText(page('anything'), '   ', loose)).toEqual([]);
  });
});

describe('splitIntoItems', () => {
  it('splits a match across text-layer spans', () => {
    const p = page('the quiet ', 'reader turns');
    const [hit] = findInText(p, 'quiet reader', loose);
    expect(hit).toBeDefined();
    expect(splitIntoItems(p, hit!.start, hit!.end)).toEqual([
      { item: 0, start: 4, end: 10 },
      { item: 1, start: 0, end: 6 },
    ]);
  });
});
