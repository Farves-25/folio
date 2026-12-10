import { fuzzyScore } from './fuzzy';

describe('fuzzyScore', () => {
  it('rejects non-subsequences', () => {
    expect(fuzzyScore('xyz', 'Open library')).toBeNull();
  });

  it('ranks substring and word-start matches above scattered ones', () => {
    const substring = fuzzyScore('lib', 'Go to library') ?? -1;
    const scattered = fuzzyScore('lib', 'Toggle list view in browser') ?? -1;
    expect(substring).toBeGreaterThan(scattered);
  });

  it('matches word initials', () => {
    expect(fuzzyScore('tdm', 'Toggle dark mode')).not.toBeNull();
  });
});
