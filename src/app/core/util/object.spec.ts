import { deepEqual, threeWayMerge, withDefaults } from './object';

describe('deepEqual', () => {
  it('compares JSON-like structures', () => {
    expect(deepEqual({ a: [1, { b: 2 }] }, { a: [1, { b: 2 }] })).toBe(true);
    expect(deepEqual({ a: 1 }, { a: 1, b: undefined })).toBe(false);
    expect(deepEqual([1, 2], [2, 1])).toBe(false);
    expect(deepEqual(null, {})).toBe(false);
  });
});

describe('threeWayMerge', () => {
  const base = { layout: 'grid', sort: { field: 'recent', dir: 'desc' }, query: '' };

  it('takes remote when local is unchanged', () => {
    const remote = { ...base, query: 'tolstoy' };
    expect(threeWayMerge(base, { ...base }, remote)).toEqual(remote);
  });

  it('keeps local when remote is unchanged', () => {
    const local = { ...base, layout: 'list' };
    expect(threeWayMerge(base, local, { ...base })).toEqual(local);
  });

  it('keeps edits to different fields from both tabs', () => {
    const local = { ...base, layout: 'list' };
    const remote = { ...base, sort: { field: 'recent', dir: 'asc' } };
    expect(threeWayMerge(base, local, remote)).toEqual({ layout: 'list', sort: { field: 'recent', dir: 'asc' }, query: '' });
  });

  it('merges nested fields independently', () => {
    const local = { ...base, sort: { field: 'title', dir: 'desc' } };
    const remote = { ...base, sort: { field: 'recent', dir: 'asc' } };
    expect(threeWayMerge(base, local, remote).sort).toEqual({ field: 'title', dir: 'asc' });
  });

  it('prefers local on a true conflict', () => {
    expect(threeWayMerge(base, { ...base, query: 'a' }, { ...base, query: 'b' }).query).toBe('a');
  });

  it('honours keys added or removed in dynamic records', () => {
    const b: Record<string, number> = { x: 1, y: 2 };
    const local: Record<string, number> = { x: 1, y: 2, z: 3 }; // added z
    const remote: Record<string, number> = { x: 1 }; // removed y
    expect(threeWayMerge(b, local, remote)).toEqual({ x: 1, z: 3 });
  });

  it('treats arrays atomically', () => {
    expect(threeWayMerge({ t: [1] }, { t: [1, 2] }, { t: [1, 3] })).toEqual({ t: [1, 2] });
  });
});

describe('withDefaults', () => {
  const defaults = { theme: 'system', reading: { brightness: 1, warmth: 0 }, map: {} as Record<string, number> };

  it('fills missing nested fields', () => {
    expect(withDefaults(defaults, { theme: 'dark', reading: { brightness: 0.8 } })).toEqual({
      theme: 'dark',
      reading: { brightness: 0.8, warmth: 0 },
      map: {},
    });
  });

  it('keeps unknown fields and dynamic record entries', () => {
    const out = withDefaults(defaults, { future: true, map: { a: 1 } }) as typeof defaults & { future: boolean };
    expect(out.future).toBe(true);
    expect(out.map).toEqual({ a: 1 });
  });

  it('replaces values of the wrong type with defaults', () => {
    expect(withDefaults(defaults, { theme: 42, reading: 'oops' })).toEqual(defaults);
    expect(withDefaults(defaults, null)).toEqual(defaults);
  });
});
